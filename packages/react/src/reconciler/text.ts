import { defaultPropName } from "@gtkx/config/elements";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { drain, indexBeforeOrEnd } from "@gtkx/utils";
import type { ContentChild, ContentKind, ElementNode, Instance, ParentNode, TextNode } from "./node.js";
import type { Props } from "./registry.js";
import { runCommitWork } from "./commit-errors.js";
import { ELEMENT_KIND, isUncommitted, TEXT_KIND } from "./node.js";
import { applyMutation, applyPlacement, applyWrite } from "./signals.js";

type InlineObject = Gdk.Paintable | Gtk.TextChildAnchor;

/** Text in which each object a buffer embeds stands at an object replacement character, keyed by its index. */
type InlineText = { text: string; objects: Map<number, InlineObject> };

/** Character offsets in a buffer, from `start` to `end`. */
type CharRange = { start: number; end: number };

/** A write that replaced the characters of a text from `start` to `end` with `length` others. */
type TextChange = CharRange & { length: number };

/**
 * Content a buffer holds from `start` to `end` and up to `anchor`, an anchor already in the buffer that stays where it
 * is, or up to its end when `anchor` is null.
 */
type BufferRun = InlineText & CharRange & { anchor: Gtk.TextChildAnchor | null };

type LaidOutTag = CharRange & { node: ElementNode; tag: Gtk.TextTag };

/** The content children of a buffer, laid out as runs, with the character offsets their tags and marks cover. */
type BufferLayout = {
    runs: BufferRun[];
    run: BufferRun;
    offset: number;
    anchors: ElementNode[];
    tags: LaidOutTag[];
    marks: { node: ElementNode; offset: number }[];
};

/**
 * The characters of a buffer from `start` to `end`, which are units `heldFrom` to `heldTo` of `held`, the text it
 * holds, set against units `from` to `to` of `content`, which it should hold there.
 */
type Span = CharRange & {
    held: string;
    heldFrom: number;
    heldTo: number;
    content: InlineText;
    from: number;
    to: number;
};

/** Replaces the characters of a span with its content, `length` characters. */
type ContentEdit = Span & TextChange;

/** A line that a span holds in both texts, linked to the line kept before it. */
type SharedLine = Pick<Span, "heldFrom" | "heldTo" | "from" | "to"> & { link: SharedLine | null };

type Match = { units: number; chars: number };

/**
 * What a buffer held when GTKX last wrote its content children: `length` characters, with each tag on its range.
 * Nothing but GTKX, such as typing, an undo or the app's own calls, has changed the first `head` or the last `tail` of
 * them since. Both are infinite until something does.
 */
type WrittenContent = { length: number; tagRanges: Map<Gtk.TextTag, CharRange>; head: number; tail: number };

const dirtyHosts: Set<ElementNode> = new Set();
const anchorMoveHosts: Set<ElementNode> = new Set();
const refusedHosts: Set<ElementNode> = new Set();
const tagTables: WeakMap<object, Gtk.TextTagTable> = new WeakMap();
const placedAnchors: WeakSet<Gtk.TextChildAnchor> = new WeakSet();
const writtenContents: WeakMap<Gtk.TextBuffer, WrittenContent> = new WeakMap();
/**
 * The text each buffer held when GTKX last wrote or read its `text`, or null once anything else changed it since. GTK
 * reports every change to a buffer's text with `changed`.
 */
const heldTexts: WeakMap<Gtk.TextBuffer, string | null> = new WeakMap();
const TEXT_CONTENT_KINDS: Set<ContentKind> = new Set(["label", "buffer", "tag"]);
const PAINTABLE_PROP = "paintable";
const TEXT_PROP = "text";
const EDITABLE_CURSOR_PROPS = ["cursor-position", "selection-bound"];
const BUFFER_CURSOR_PROPS = ["cursor-position", "has-selection"];
const OBJECT_UNIT = 0xfffc;
const OBJECT_CHAR = String.fromCharCode(OBJECT_UNIT);
const BUFFER_TEXT_PROPS = [TEXT_PROP, defaultPropName(TEXT_PROP)];

const CONTENT_MIX_RULES: { kind: ContentKind; props: string[]; message: string }[] = [
    {
        kind: "label",
        props: ["label"],
        message: "<GtkLabel> cannot mix a `label` prop with text children; use one or the other",
    },
    {
        kind: "buffer",
        props: BUFFER_TEXT_PROPS,
        message:
            "<GtkTextBuffer> cannot mix a `text` or `defaultText` prop with content children; use one or the other",
    },
    {
        kind: "anchor",
        props: [PAINTABLE_PROP],
        message: "<GtkTextChildAnchor> cannot mix a `paintable` prop with a child widget; use one or the other",
    },
];

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;

const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** How many characters the UTF-16 units of `text` from `from` to `to` make up. */
const charsIn = (text: string, from: number, to: number): number => {
    let chars = to - from;

    for (let unit = from + 1; unit < to; unit += 1) {
        if (isLowSurrogate(text.charCodeAt(unit)) && isHighSurrogate(text.charCodeAt(unit - 1))) {
            chars -= 1;
        }
    }

    return chars;
};

const charLength = (text: string): number => charsIn(text, 0, text.length);

const bufferText = (buffer: Gtk.TextBuffer, includesHidden: boolean): string =>
    buffer.getText(buffer.getStartIter(), buffer.getEndIter(), includesHidden);

const currentText = (object: GObject.Object): string | null => {
    if (object instanceof Gtk.TextBuffer) {
        return bufferText(object, false);
    }

    if (object instanceof Gtk.Editable || object instanceof Gtk.EntryBuffer) {
        return object.getText();
    }

    return null;
};

const hasSameText = (object: GObject.Object, prop: string, value: unknown): boolean =>
    prop === TEXT_PROP && typeof value === "string" && currentText(object) === value;

/** Records that `buffer` holds `text`, as GTKX just wrote or read it, until anything else changes the buffer. */
const holdText = (buffer: Gtk.TextBuffer, text: string): string => {
    if (!heldTexts.has(buffer)) {
        buffer.connect("changed", () => {
            heldTexts.set(buffer, null);
        });
    }

    heldTexts.set(buffer, text);

    return text;
};

/**
 * The text of `buffer` to compare with `rendered`, read from it only when something other than GTKX changed it since GTKX
 * last wrote or read it, or when that text differs from `rendered`. It leaves out the text that tags hide, as the
 * buffer's own `text` does, unless `rendered` includes it.
 */
const heldText = (buffer: Gtk.TextBuffer, rendered: unknown): string => {
    const held = heldTexts.get(buffer) ?? bufferText(buffer, false);

    return holdText(buffer, held !== rendered && bufferText(buffer, true) === rendered ? rendered : held);
};

/** How many characters `held` and `next` share at their start. */
const sharedStart = (held: readonly string[], next: readonly string[]): number => {
    const mismatch = held.findIndex((char, index) => char !== next[index]);

    return mismatch === -1 ? held.length : mismatch;
};

/** The change that turns `before` into `after`: the characters between those both start with and those both end with. */
const textChange = (before: string, after: string): TextChange => {
    const held = [...before];
    const next = [...after];
    const start = sharedStart(held, next);
    const end = sharedStart(held.slice(start).reverse(), next.slice(start).reverse());

    return { start, end: held.length - end, length: next.length - start - end };
};

/**
 * Where `offset` lies once `change` is made. An offset before the change, or where it inserts text, stays; an offset
 * after it moves with the text that follows; an offset inside the replaced characters stays within the new ones.
 */
const movedOffset = (offset: number, { start, end, length }: TextChange): number => {
    if (offset <= start) {
        return offset;
    }

    return offset >= end ? offset - end + start + length : Math.min(offset, start + length);
};

/**
 * Runs `move`, a write that moves the cursor of `object` on its way to where it leaves it, while the handlers of
 * `props`, the properties that report that cursor, stay quiet, then notifies each one `move` left at another value.
 */
const movingCursor = (object: GObject.Object, props: readonly string[], move: () => void): void => {
    const [prop, ...rest] = props;

    if (prop === undefined) {
        move();

        return;
    }

    const before = getObjectProperty(object, prop);
    applyWrite(prop, () => {
        movingCursor(object, rest, move);
    });

    if (!Object.is(getObjectProperty(object, prop), before)) {
        object.notify(prop);
    }
};

/**
 * TODO: GTK reports the lower end of a selection as the cursor of an editable that delegates to another, such as
 * `GtkEntry` or `AdwEntryRow`, and its upper end as the selection bound, so the cursor is read from the innermost
 * delegate. Remove once a GTK release that GTKX supports reports both ends on the delegating editable.
 * https://github.com/gtkx-org/gtkx/issues/1328
 */
const cursorHolder = (editable: Gtk.Editable): Gtk.Editable => {
    const delegate = editable.getDelegate();

    return delegate === null ? editable : cursorHolder(delegate);
};

/**
 * Runs `write`, which replaces the text `editable` shows, keeping its cursor and selection on the characters around
 * them, as {@link movedOffset} places them. The cursor's handlers hear only where it ends.
 */
const keepingEditableSelection = (editable: Gtk.Editable, write: () => void): void => {
    const holder = cursorHolder(editable);
    const cursor = holder.cursorPosition;
    const bound = holder.selectionBound;
    const before = editable.text;

    movingCursor(editable, EDITABLE_CURSOR_PROPS, () => {
        write();
        const change = textChange(before, editable.text);
        holder.selectRegion(movedOffset(bound, change), movedOffset(cursor, change));
    });
};

/** Writes `text` to `editable`, keeping its cursor and selection on the characters around them. */
const writeEditableText = (editable: Gtk.Editable, text: string): void => {
    keepingEditableSelection(editable, () => {
        editable.text = text;
    });
};

/**
 * Runs `write`, which replaces text of `buffer` and returns those changes in the order they appear in it, keeping its
 * cursor and selection on the characters around them, as {@link movedOffset} places them through each change from the
 * last. The cursor's handlers hear only where it ends.
 */
const keepingBufferSelection = (buffer: Gtk.TextBuffer, write: () => TextChange[]): void => {
    const cursor = buffer.cursorPosition;
    const bound = buffer.getIterAtMark(buffer.getSelectionBound()).getOffset();

    movingCursor(buffer, BUFFER_CURSOR_PROPS, () => {
        const changes = write();

        if (changes.length > 0) {
            buffer.selectRange(
                buffer.getIterAtOffset(changes.reduceRight(movedOffset, cursor)),
                buffer.getIterAtOffset(changes.reduceRight(movedOffset, bound)),
            );
        }
    });
};

const textRestrictionError = (text: string): Error =>
    new Error(
        "Text strings must be rendered within a <GtkLabel> or <GtkTextBuffer> element; " +
            `received ${JSON.stringify(text)}`,
    );

/** Whether an element whose content is of kind `contentKind`, or that holds no content, takes text children. */
const canAcceptText = (contentKind: ContentKind | null): boolean =>
    contentKind !== null && TEXT_CONTENT_KINDS.has(contentKind);

const isBufferContent = (child: ElementNode): boolean =>
    child.contentKind === "tag" || child.contentKind === "anchor" || child.object instanceof Gtk.TextMark;

const CONTENT_ELEMENTS: Record<ContentKind, (child: ElementNode) => boolean> = {
    label: () => false,
    buffer: isBufferContent,
    tag: isBufferContent,
    anchor: (child) => child.object instanceof Gtk.Widget,
};

const isContentElement = (host: ElementNode, child: ElementNode): boolean =>
    host.contentKind !== null && CONTENT_ELEMENTS[host.contentKind](child);

const isRootHost = (node: ElementNode): boolean => node.contentKind === "label" || node.contentKind === "buffer";

const mapElementParent = <T>(parent: ParentNode | null, map: (element: ElementNode) => T): T | null =>
    parent !== null && parent.kind === ELEMENT_KIND ? map(parent) : null;

const parentElement = (node: ElementNode): ElementNode | null => mapElementParent(node.parent, (parent) => parent);

const getRootHost = (node: ElementNode): ElementNode | null => {
    let current: ElementNode | null = node;

    while (current !== null) {
        if (isRootHost(current)) {
            return current;
        }

        current = parentElement(current);
    }

    return null;
};

/** Queues the text of the host that holds `host` for the end of the commit, once React has committed that host. */
const markTextDirty = (host: ElementNode): void => {
    const root = getRootHost(host);

    if (root !== null && !isUncommitted(root)) {
        dirtyHosts.add(root);
    }
};

const enclosingHost = (node: TextNode): ElementNode | null => mapElementParent(node.parent, getRootHost);

/** The anchors that `nodes` hold and that their buffer holds, in content order. */
const placedAnchorsIn = (nodes: readonly ContentChild[]): Gtk.TextChildAnchor[] =>
    nodes.flatMap((node) => {
        if (node.kind === TEXT_KIND) {
            return [];
        }

        if (node.contentKind === "tag") {
            return placedAnchorsIn(node.content);
        }

        const anchor = node.object;

        return anchor instanceof Gtk.TextChildAnchor && placedAnchors.has(anchor) && !anchor.getDeleted()
            ? [anchor]
            : [];
    });

/** Whether `buffer` holds `anchors` in the order they come in. */
const isInBufferOrder = (buffer: Gtk.TextBuffer, anchors: readonly Gtk.TextChildAnchor[]): boolean => {
    const offsets = anchors.map((anchor) => buffer.getIterAtChildAnchor(anchor).getOffset());

    return offsets.every((offset, index) => offset > (offsets[index - 1] ?? -1));
};

const anchorOrderError = (): Error =>
    new Error(
        "<GtkTextChildAnchor> cannot move past another anchor in its buffer; " +
            "give the anchor that moves a new key so it is created anew",
    );

/**
 * Throws when the moves of this commit carried an anchor that the content of `host` holds past another, which GTK
 * cannot do, and keeps the buffer as it is for the rest of the commit. Call it once every child of `host` is in place.
 */
const validateAnchorMoves = (host: Instance): void => {
    if (host.kind !== ELEMENT_KIND || !anchorMoveHosts.delete(host)) {
        return;
    }

    const root = getRootHost(host);

    if (
        root !== null &&
        root.object instanceof Gtk.TextBuffer &&
        !isInBufferOrder(root.object, placedAnchorsIn(host.content))
    ) {
        refusedHosts.add(root);
        throw anchorOrderError();
    }
};

const addContent = (host: ElementNode, child: ContentChild, before: ContentChild | null): void => {
    const content = host.content;
    const existing = content.indexOf(child);

    if (existing !== -1) {
        if (placedAnchorsIn([child]).length > 0) {
            anchorMoveHosts.add(host);
        }

        content.splice(existing, 1);
    }

    content.splice(
        indexBeforeOrEnd(content, before, (item, target) => item === target),
        0,
        child,
    );

    child.parent = host;
    markTextDirty(host);
};

const releaseAnchoredWidget = (node: ContentChild): void => {
    if (node.kind !== ELEMENT_KIND || !(node.object instanceof Gtk.Widget)) {
        return;
    }

    const view = node.object.getParent();

    if (view instanceof Gtk.TextView) {
        view.remove(node.object);
    }
};

const removeContent = (host: ElementNode, child: ContentChild): void => {
    const index = host.content.indexOf(child);

    if (index !== -1) {
        host.content.splice(index, 1);
    }

    if (host.contentKind === "anchor") {
        releaseAnchoredWidget(child);
    }

    markTextDirty(host);
};

const validateContentMix = (node: ElementNode, props: Props): void => {
    if (node.content.length === 0) {
        return;
    }

    const violated = CONTENT_MIX_RULES.find(
        (rule) => rule.kind === node.contentKind && rule.props.some((prop) => props[prop] !== undefined),
    );

    if (violated !== undefined) {
        throw new Error(violated.message);
    }
};

const detachTag = (tag: Gtk.TextTag, table: Gtk.TextTagTable, name: string | null): void => {
    const previous = tagTables.get(tag);

    if (previous !== undefined && previous !== table) {
        previous.remove(tag);
    }

    if (name === null) {
        return;
    }

    const existing = table.lookup(name);

    if (existing !== null && existing !== tag) {
        table.remove(existing);
        tagTables.delete(existing);
    }
};

const addTag = (table: Gtk.TextTagTable, { node, tag }: LaidOutTag): void => {
    const name = typeof node.props.name === "string" ? node.props.name : null;
    detachTag(tag, table, name);

    if (name === null || table.lookup(name) !== tag) {
        table.add(tag);
    }

    tagTables.set(tag, table);
};

const releaseTag = (tag: Gtk.TextTag): void => {
    const table = tagTables.get(tag);

    if (table === undefined) {
        return;
    }

    applyMutation(() => {
        table.remove(tag);
    });
    tagTables.delete(tag);
};

const releaseMark = (mark: Gtk.TextMark): void => {
    const buffer = mark.getBuffer();

    if (buffer === null) {
        return;
    }

    applyMutation(() => {
        buffer.deleteMark(mark);
    });
};

const releaseTextResource = (node: ElementNode): void => {
    if (node.contentKind === "tag" && node.object instanceof Gtk.TextTag) {
        releaseTag(node.object);
    } else if (node.object instanceof Gtk.TextMark) {
        releaseMark(node.object);
    }
};

const emptyRun = (start: number): BufferRun => ({ text: "", objects: new Map(), anchor: null, start, end: start });

const addObject = (layout: BufferLayout, object: InlineObject): void => {
    layout.run.objects.set(layout.run.text.length, object);
    layout.run.text += OBJECT_CHAR;
    layout.offset += 1;
};

/** Lays out `text`. The half of a surrogate pair it starts with adds no character when the text before holds the other. */
const addText = (layout: BufferLayout, text: string): void => {
    const { run } = layout;
    const completesPair =
        isLowSurrogate(text.charCodeAt(0)) && isHighSurrogate(run.text.charCodeAt(run.text.length - 1));
    run.text += text;
    layout.offset += charLength(text) - (completesPair ? 1 : 0);
};

/** Lays out the tag element `node`, before the tags in it: GTK ranks a tag above those its table already holds. */
const layOutTag = (layout: BufferLayout, node: ElementNode, tag: Gtk.TextTag): void => {
    const laidOut = { node, tag, start: layout.offset, end: layout.offset };
    layout.tags.push(laidOut);
    layOutContent(layout, node.content);
    laidOut.end = layout.offset;
};

const contentPaintable = (node: ElementNode): Gdk.Paintable | null => {
    const value = node.props[PAINTABLE_PROP];

    return value instanceof Gdk.Paintable ? value : null;
};

const isContentPaintableProp = (node: ElementNode, name: string): boolean =>
    name === PAINTABLE_PROP && node.contentKind === "anchor";

/**
 * Lays out the anchor element `node`: its paintable, or its anchor. GTK takes an anchor only once, so an anchor already
 * in the buffer ends the run before it and stays where it is, and one GTK has deleted from the buffer is left out.
 */
const layOutAnchor = (layout: BufferLayout, node: ElementNode): void => {
    const paintable = contentPaintable(node);
    const anchor = node.object;

    if (paintable !== null) {
        addObject(layout, paintable);
    } else if (anchor instanceof Gtk.TextChildAnchor && !placedAnchors.has(anchor)) {
        addObject(layout, anchor);
        layout.anchors.push(node);
    } else if (anchor instanceof Gtk.TextChildAnchor && !anchor.getDeleted()) {
        layout.run.anchor = anchor;
        layout.run.end = layout.offset;
        layout.offset += 1;
        layout.run = emptyRun(layout.offset);
        layout.runs.push(layout.run);
        layout.anchors.push(node);
    }
};

const layOutContent = (layout: BufferLayout, nodes: ContentChild[]): void => {
    for (const child of nodes) {
        if (child.kind === TEXT_KIND) {
            addText(layout, child.text);
        } else if (child.object instanceof Gtk.TextTag) {
            layOutTag(layout, child, child.object);
        } else if (child.contentKind === "anchor") {
            layOutAnchor(layout, child);
        } else {
            layout.marks.push({ node: child, offset: layout.offset });
        }
    }
};

const isSameObject = (buffer: Gtk.TextBuffer, offset: number, content: InlineText, index: number): boolean => {
    const iter = buffer.getIterAtOffset(offset);

    return (content.objects.get(index) ?? null) === (iter.getPaintable() ?? iter.getChildAnchor());
};

/** Measures the start of `span` that the text of `buffer` there and the span's content share. */
const matchStart = (buffer: Gtk.TextBuffer, span: Span): Match => {
    const { held, heldFrom, content, from } = span;
    const limit = Math.min(span.heldTo - heldFrom, span.to - from);
    let units = 0;
    let chars = 0;

    while (units < limit) {
        const unit = held.charCodeAt(heldFrom + units);

        if (
            unit !== content.text.charCodeAt(from + units) ||
            (unit === OBJECT_UNIT && !isSameObject(buffer, span.start + chars, content, from + units))
        ) {
            break;
        }

        chars += isLowSurrogate(unit) ? 0 : 1;
        units += 1;
    }

    return units > 0 && isHighSurrogate(held.charCodeAt(heldFrom + units - 1))
        ? { units: units - 1, chars: chars - 1 }
        : { units, chars };
};

/** Measures the end of `span` that the text of `buffer` there and the span's content share, within `limit` units. */
const matchEnd = (buffer: Gtk.TextBuffer, span: Span, limit: number): Match => {
    const { held, heldTo, content, to } = span;
    let units = 0;
    let chars = 0;

    while (units < limit) {
        const index = to - 1 - units;
        const unit = held.charCodeAt(heldTo - 1 - units);

        if (
            unit !== content.text.charCodeAt(index) ||
            (unit === OBJECT_UNIT && !isSameObject(buffer, span.end - chars - 1, content, index))
        ) {
            break;
        }

        chars += isLowSurrogate(unit) ? 0 : 1;
        units += 1;
    }

    return units > 0 && isLowSurrogate(held.charCodeAt(heldTo - units))
        ? { units: units - 1, chars }
        : { units, chars };
};

/** Returns `span` without the start and end its two texts share, or null when they hold the same. */
const trimSpan = (buffer: Gtk.TextBuffer, span: Span): Span | null => {
    const heldUnits = span.heldTo - span.heldFrom;
    const units = span.to - span.from;
    const head = matchStart(buffer, span);
    const tail = matchEnd(buffer, span, Math.min(heldUnits, units) - head.units);

    if (heldUnits === units && head.units + tail.units === units) {
        return null;
    }

    return {
        ...span,
        start: span.start + head.chars,
        end: span.end - tail.chars,
        heldFrom: span.heldFrom + head.units,
        heldTo: span.heldTo - tail.units,
        from: span.from + head.units,
        to: span.to - tail.units,
    };
};

/** The unit after the line of `text` that starts at `from`, or `to` when the line runs past it. */
const lineEnd = (text: string, from: number, to: number): number => {
    const newline = text.indexOf("\n", from);

    return newline === -1 || newline >= to ? to : newline + 1;
};

/**
 * The unit each line of the text `span` holds starts at, or null for a line it holds more than once or that embeds an
 * object.
 */
const heldLines = (span: Span): Map<string, number | null> => {
    const lines: Map<string, number | null> = new Map();
    let heldFrom = span.heldFrom;

    while (heldFrom < span.heldTo) {
        const heldTo = lineEnd(span.held, heldFrom, span.heldTo);
        const line = span.held.slice(heldFrom, heldTo);
        lines.set(line, lines.has(line) || line.includes(OBJECT_CHAR) ? null : heldFrom);
        heldFrom = heldTo;
    }

    return lines;
};

/**
 * The lines `span` holds in both texts that an edit of the rest keeps: the longest run of lines the held text holds
 * once that the content holds in the same order.
 */
const sharedLines = (span: Span): SharedLine[] => {
    const lines = heldLines(span);
    const { text } = span.content;
    const tails: SharedLine[] = [];
    let from = span.from;

    while (from < span.to) {
        const to = lineEnd(text, from, span.to);
        const heldFrom = lines.get(text.slice(from, to)) ?? null;

        if (heldFrom !== null) {
            let low = 0;
            let high = tails.length;

            while (low < high) {
                const middle = (low + high) >>> 1;

                if ((tails[middle]?.heldFrom ?? heldFrom) < heldFrom) {
                    low = middle + 1;
                } else {
                    high = middle;
                }
            }

            tails[low] = { heldFrom, heldTo: heldFrom + to - from, from, to, link: tails[low - 1] ?? null };
        }

        from = to;
    }

    const shared: SharedLine[] = [];

    for (let line = tails.at(-1) ?? null; line !== null; line = line.link) {
        shared.push(line);
    }

    return shared.reverse();
};

/**
 * Returns the edits, in the order they appear in the buffer, that make the characters of `buffer` from `start` to `end`
 * hold `written`: one for each stretch that differs between the lines both hold, as {@link sharedLines} finds them. Half
 * of a surrogate pair on its own becomes a replacement character, as GTK holds only valid Unicode.
 */
const diffContent = (buffer: Gtk.TextBuffer, start: number, end: number, written: InlineText): ContentEdit[] => {
    const content = { ...written, text: written.text.toWellFormed() };
    const held = buffer.getSlice(buffer.getIterAtOffset(start), buffer.getIterAtOffset(end), true);
    const span = trimSpan(buffer, {
        start,
        end,
        held,
        heldFrom: 0,
        heldTo: held.length,
        content,
        from: 0,
        to: content.text.length,
    });

    if (span === null) {
        return [];
    }

    const stretches: Span[] = [];
    let rest = span;

    for (const line of sharedLines(span)) {
        const lineStart = rest.start + charsIn(held, rest.heldFrom, line.heldFrom);
        stretches.push({ ...rest, end: lineStart, heldTo: line.heldFrom, to: line.from });
        rest = {
            ...rest,
            start: lineStart + charsIn(held, line.heldFrom, line.heldTo),
            heldFrom: line.heldTo,
            from: line.to,
        };
    }

    stretches.push(rest);

    return stretches.flatMap((stretch) => {
        const edit = trimSpan(buffer, stretch);

        return edit === null ? [] : [{ ...edit, length: charsIn(content.text, edit.from, edit.to) }];
    });
};

const insertObject = (buffer: Gtk.TextBuffer, iter: Gtk.TextIter, object: InlineObject): void => {
    if (object instanceof Gtk.TextChildAnchor) {
        buffer.insertChildAnchor(iter, object);
        placedAnchors.add(object);
    } else {
        buffer.insertPaintable(iter, object);
    }
};

const insertText = (buffer: Gtk.TextBuffer, iter: Gtk.TextIter, text: string): void => {
    if (text !== "") {
        buffer.insert(iter, text, -1);
    }
};

/**
 * Applies `edit` at one iterator, which GTK leaves where it deleted the old characters and moves past each piece of
 * content it inserts, so the content goes in from its start.
 */
const applyEdit = (buffer: Gtk.TextBuffer, { start, end, content, from, to }: ContentEdit): void => {
    const iter = buffer.getIterAtOffset(start);

    if (end > start) {
        buffer.delete(iter, buffer.getIterAtOffset(end));
    }

    let pieceStart = from;

    for (const [index, object] of content.objects) {
        if (index >= from && index < to) {
            insertText(buffer, iter, content.text.slice(pieceStart, index));
            insertObject(buffer, iter, object);
            pieceStart = index + 1;
        }
    }

    insertText(buffer, iter, content.text.slice(pieceStart, to));
};

/** Applies `edits`, in the order they appear in the buffer, from the last, so each finds its characters in place. */
const applyEdits = (buffer: Gtk.TextBuffer, edits: readonly ContentEdit[]): void => {
    for (const edit of edits.toReversed()) {
        applyEdit(buffer, edit);
    }
};

/** Returns the edits, in the order they appear in `buffer`, that make it hold `runs`: none when it already does. */
const diffRuns = (buffer: Gtk.TextBuffer, runs: BufferRun[]): ContentEdit[] => {
    let start = 0;

    return runs.flatMap((run) => {
        const end = run.anchor === null ? buffer.getCharCount() : buffer.getIterAtChildAnchor(run.anchor).getOffset();
        const edits = diffContent(buffer, start, end, run);
        start = end + 1;

        return edits;
    });
};

/**
 * Applies `edits` of the content children of `node` to its `buffer`, so the tags on the rest stay. As a `text` write
 * does, it replaces the undo history and keeps the cursor and the selection, except that the first text of an empty
 * buffer leaves the cursor after it. The handlers of the other properties it changes run after the commit.
 */
const writeEdits = (node: ElementNode, buffer: Gtk.TextBuffer, edits: ContentEdit[]): void => {
    if (edits.length === 0) {
        return;
    }

    const isEmpty = buffer.getCharCount() === 0;

    applyPlacement(node, () => {
        applyWrite(TEXT_PROP, () => {
            keepingBufferSelection(buffer, () => {
                buffer.beginIrreversibleAction();
                applyEdits(buffer, edits);
                buffer.endIrreversibleAction();

                return isEmpty ? [] : edits;
            });
        });
    });
};

/**
 * Writes `text` to `buffer`, changing only the characters that differ from what it holds, and returns those changes in
 * the order they appear in it: none when the buffer already holds `text`.
 */
const replaceBufferText = (buffer: Gtk.TextBuffer, text: string): TextChange[] => {
    const edits = diffContent(buffer, 0, buffer.getCharCount(), { text, objects: new Map() });
    applyEdits(buffer, edits);
    holdText(buffer, text);

    return edits;
};

const attachAnchoredWidget = (view: Gtk.TextView | null, node: ElementNode): void => {
    const anchor = node.object;
    const child = node.content[0];

    if (
        view !== null &&
        anchor instanceof Gtk.TextChildAnchor &&
        child?.kind === ELEMENT_KIND &&
        child.object instanceof Gtk.Widget &&
        child.object.getParent() === null
    ) {
        view.addChildAtAnchor(child.object, anchor);
    }
};

/** Returns whether `tag` covers exactly the characters of `buffer` from `start` to `end`. */
const coversExactly = (buffer: Gtk.TextBuffer, { tag, start, end }: LaidOutTag): boolean => {
    const iter = buffer.getStartIter();

    if (!iter.startsTag(tag) && !iter.forwardToTagToggle(tag)) {
        return start === end;
    }

    if (iter.getOffset() !== start) {
        return false;
    }

    iter.forwardToTagToggle(tag);

    return iter.getOffset() === end && !iter.forwardToTagToggle(tag);
};

/** Starts the record of `buffer`, before GTKX first writes to it, and keeps it up to date with what changes there. */
const trackContent = (buffer: Gtk.TextBuffer): WrittenContent => {
    const content: WrittenContent = { length: 0, tagRanges: new Map(), head: Infinity, tail: Infinity };

    const recordEdit = (start: number, end: number): void => {
        content.head = Math.min(content.head, start);
        content.tail = Math.min(content.tail, buffer.getCharCount() - end);
    };

    const recordInsertion = (location: Pick<Gtk.TextIter, "getOffset">): void => {
        const offset = location.getOffset();
        recordEdit(offset, offset);
    };

    buffer.connect("insert-text", recordInsertion);
    buffer.connect("insert-paintable", recordInsertion);
    buffer.connect("insert-child-anchor", recordInsertion);
    buffer.connect("delete-range", (start, end) => {
        recordEdit(start.getOffset(), end.getOffset());
    });

    const forgetTag = (tag: Gtk.TextTag): void => {
        content.tagRanges.delete(tag);
    };

    buffer.connect("apply-tag", forgetTag);
    buffer.connect("remove-tag", forgetTag);

    return content;
};

/** The one change that covers everything but GTKX's own writes since GTKX wrote `content` to `buffer`. */
const outsideChange = (buffer: Gtk.TextBuffer, { length, head, tail }: WrittenContent): TextChange => ({
    start: head,
    end: length - tail,
    length: buffer.getCharCount() - head - tail,
});

/** Where a tag on `range` lies once `change` is made, or null when the change touches the range. */
const movedRange = (range: CharRange | null, { start, end, length }: TextChange): CharRange | null => {
    if (range === null || range.end < start) {
        return range;
    }

    const shift = length - end + start;

    return range.start > end ? { start: range.start + shift, end: range.end + shift } : null;
};

/**
 * Makes the tag of `laidOut` cover its range. GTK moves a tag with the text around it, so the range `written` holds for
 * a tag and `changes`, those made since with the latest first, tell where it is. Only a tag they touch is read back.
 */
const applyTagRange = (
    buffer: Gtk.TextBuffer,
    table: Gtk.TextTagTable,
    laidOut: LaidOutTag,
    written: WrittenContent,
    changes: readonly TextChange[],
): void => {
    const { tag, start, end } = laidOut;

    if (tagTables.get(tag) === table) {
        const current = changes.reduceRight(movedRange, written.tagRanges.get(tag) ?? null);

        if (current === null ? coversExactly(buffer, laidOut) : current.start === start && current.end === end) {
            return;
        }

        buffer.removeTag(tag, buffer.getStartIter(), buffer.getEndIter());
    } else {
        addTag(table, laidOut);
    }

    buffer.applyTag(tag, buffer.getIterAtOffset(start), buffer.getIterAtOffset(end));
};

const placeMark = (buffer: Gtk.TextBuffer, node: ElementNode, offset: number): void => {
    const mark = node.object;

    if (!(mark instanceof Gtk.TextMark)) {
        return;
    }

    const iter = buffer.getIterAtOffset(offset);

    if (mark.getBuffer() === null) {
        buffer.addMark(mark, iter);
    } else {
        buffer.moveMark(mark, iter);
    }
};

const syncBuffer = (node: ElementNode): void => {
    const buffer = node.object;

    if (BUFFER_TEXT_PROPS.some((prop) => node.props[prop] !== undefined) || !(buffer instanceof Gtk.TextBuffer)) {
        return;
    }

    const run = emptyRun(0);
    const layout: BufferLayout = { runs: [run], run, offset: 0, anchors: [], tags: [], marks: [] };
    layOutContent(layout, node.content);
    layout.run.end = layout.offset;

    const placed = layout.runs.flatMap(({ anchor }) => (anchor === null ? [] : [anchor]));

    if (!isInBufferOrder(buffer, placed)) {
        throw anchorOrderError();
    }

    const written = writtenContents.getOrInsertComputed(buffer, trackContent);
    const change = outsideChange(buffer, written);
    const edits = diffRuns(buffer, layout.runs);
    const changes = [...edits, change];
    writeEdits(node, buffer, edits);

    applyMutation(() => {
        for (const anchor of layout.anchors) {
            attachAnchoredWidget(node.bufferView, anchor);
        }

        const table = buffer.getTagTable();

        for (const tag of layout.tags) {
            applyTagRange(buffer, table, tag, written, changes);
        }

        for (const mark of layout.marks) {
            placeMark(buffer, mark.node, mark.offset);
        }
    });

    written.length = buffer.getCharCount();
    written.tagRanges = new Map(layout.tags.map((laidOut) => [laidOut.tag, laidOut]));
    written.head = Infinity;
    written.tail = Infinity;
};

const rebuildLabel = (node: ElementNode): void => {
    if (node.props.label !== undefined) {
        return;
    }

    const label = node.object;

    if (!(label instanceof Gtk.Label)) {
        return;
    }

    label.setLabel(node.content.map((child) => (child.kind === TEXT_KIND ? child.text : "")).join(""));
};

const syncTextHost = (host: ElementNode): void => {
    if (host.contentKind === "label") {
        rebuildLabel(host);
    } else if (host.contentKind === "buffer") {
        syncBuffer(host);
    }
};

const flushTextHosts = (): void => {
    drain(dirtyHosts, (host) => {
        if (!refusedHosts.has(host)) {
            runCommitWork(host, syncTextHost);
        }
    });
    refusedHosts.clear();
    anchorMoveHosts.clear();
};

export {
    TEXT_PROP,
    charLength,
    textRestrictionError,
    heldText,
    hasSameText,
    keepingBufferSelection,
    replaceBufferText,
    keepingEditableSelection,
    writeEditableText,
    canAcceptText,
    isContentElement,
    isContentPaintableProp,
    markTextDirty,
    enclosingHost,
    addContent,
    removeContent,
    releaseTextResource,
    validateContentMix,
    validateAnchorMoves,
    flushTextHosts,
};
