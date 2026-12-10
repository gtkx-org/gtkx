import { defaultPropName } from "@gtkx/config/elements";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { drain, indexBeforeOrEnd } from "@gtkx/utils";
import type { ContentChild, ContentKind, ElementNode, ParentNode, TextNode } from "./node.js";
import type { Props } from "./registry.js";
import { ELEMENT_KIND, isUncommitted, TEXT_KIND } from "./node.js";
import { applyMutation, applyWrite } from "./signals.js";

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

type LaidOutTag = CharRange & { node: ElementNode };

/** The content children of a buffer, laid out as runs, with the character offsets their tags and marks cover. */
type BufferLayout = {
    runs: BufferRun[];
    run: BufferRun;
    offset: number;
    anchors: ElementNode[];
    tags: LaidOutTag[];
    marks: { node: ElementNode; offset: number }[];
};

/** Replaces the characters of a buffer from `start` to `end` with the UTF-16 units of `content` from `from` to `to`. */
type ContentEdit = CharRange & { content: InlineText; from: number; to: number };

type Match = { units: number; chars: number };

const dirtyHosts: Set<ElementNode> = new Set();
const tagTables: WeakMap<object, Gtk.TextTagTable> = new WeakMap();
const placedAnchors: WeakSet<Gtk.TextChildAnchor> = new WeakSet();
/**
 * Whether each buffer GTKX has written its content children to changed since then by anything but that write, such as
 * typing, an undo or the app's own calls. GTK reports every change to a buffer's text with `changed`.
 */
const editedBuffers: WeakMap<Gtk.TextBuffer, boolean> = new WeakMap();
/** The range each tag covered when GTKX last wrote the content of its buffer. */
const writtenTagRanges: WeakMap<Gtk.TextTag, CharRange> = new WeakMap();
/**
 * The text each buffer held when GTKX last wrote or read its `text`, or null once anything else changed it since. GTK
 * reports every change to a buffer's text with `changed`.
 */
const heldTexts: WeakMap<Gtk.TextBuffer, string | null> = new WeakMap();
const TEXT_CONTENT_KINDS: Set<string> = new Set(["label", "buffer", "tag"]);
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

const charLength = (text: string): number => text[Symbol.iterator]().toArray().length;

const bufferText = (buffer: Gtk.TextBuffer): string =>
    buffer.getText(buffer.getStartIter(), buffer.getEndIter(), false);

const currentText = (object: GObject.Object): string | null => {
    if (object instanceof Gtk.TextBuffer) {
        return bufferText(object);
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

/** The text of `buffer`, read from it only when something other than GTKX changed it since GTKX last wrote or read it. */
const heldText = (buffer: Gtk.TextBuffer): string => heldTexts.get(buffer) ?? holdText(buffer, bufferText(buffer));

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
 * Runs `write`, which replaces text of `buffer` and returns that change, keeping its cursor and selection on the
 * characters around them, as {@link movedOffset} places them. The cursor's handlers hear only where it ends.
 */
const keepingBufferSelection = (buffer: Gtk.TextBuffer, write: () => TextChange | null): void => {
    const cursor = buffer.cursorPosition;
    const bound = buffer.getIterAtMark(buffer.getSelectionBound()).getOffset();

    movingCursor(buffer, BUFFER_CURSOR_PROPS, () => {
        const change = write();

        if (change !== null) {
            buffer.selectRange(
                buffer.getIterAtOffset(movedOffset(cursor, change)),
                buffer.getIterAtOffset(movedOffset(bound, change)),
            );
        }
    });
};

const textRestrictionError = (text: string): Error =>
    new Error(
        "Text strings must be rendered within a <GtkLabel> or <GtkTextBuffer> element; " +
            `received ${JSON.stringify(text)}`,
    );

const canAcceptText = (host: ElementNode): boolean =>
    host.contentKind !== null && TEXT_CONTENT_KINDS.has(host.contentKind);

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

const holdsPlacedAnchor = (node: ContentChild): boolean => {
    if (node.kind === TEXT_KIND) {
        return false;
    }

    if (node.contentKind === "tag") {
        return node.content.some(holdsPlacedAnchor);
    }

    return node.object instanceof Gtk.TextChildAnchor && placedAnchors.has(node.object);
};

/** Throws when moving `child`, already in `content`, before `before` carries an anchor in the buffer past another. */
const validateAnchorMove = (content: ContentChild[], child: ContentChild, before: ContentChild | null): void => {
    if (!holdsPlacedAnchor(child)) {
        return;
    }

    const from = content.indexOf(child);
    const to = indexBeforeOrEnd(content, before, (item, target) => item === target);
    const passed = to > from ? content.slice(from + 1, to) : content.slice(to, from);

    if (passed.some(holdsPlacedAnchor)) {
        throw new Error(
            "<GtkTextChildAnchor> cannot move past another anchor in its buffer; " +
                "give the anchor that moves a new key so it is created anew",
        );
    }
};

const addContent = (host: ElementNode, child: ContentChild, before: ContentChild | null): void => {
    const content = host.content;
    const existing = content.indexOf(child);

    if (existing !== -1) {
        validateAnchorMove(content, child, before);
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

const ensureTag = (table: Gtk.TextTagTable, node: ElementNode): void => {
    const tag = node.object;

    if (!(tag instanceof Gtk.TextTag) || tagTables.get(tag) === table) {
        return;
    }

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

const layOutTag = (layout: BufferLayout, node: ElementNode): void => {
    const start = layout.offset;
    layOutContent(layout, node.content);
    layout.tags.push({ node, start, end: layout.offset });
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
            layout.run.text += child.text;
            layout.offset += charLength(child.text);
        } else if (child.contentKind === "tag") {
            layOutTag(layout, child);
        } else if (child.contentKind === "anchor") {
            layOutAnchor(layout, child);
        } else {
            layout.marks.push({ node: child, offset: layout.offset });
        }
    }
};

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;

const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

const isSameObject = (buffer: Gtk.TextBuffer, offset: number, content: InlineText, index: number): boolean => {
    const iter = buffer.getIterAtOffset(offset);

    return (content.objects.get(index) ?? null) === (iter.getPaintable() ?? iter.getChildAnchor());
};

/** Measures the start of `held`, the text of `buffer` from `start`, that `content` already holds. */
const matchStart = (buffer: Gtk.TextBuffer, start: number, held: string, content: InlineText): Match => {
    const limit = Math.min(held.length, content.text.length);
    let units = 0;
    let chars = 0;

    while (units < limit) {
        const unit = held.charCodeAt(units);

        if (
            unit !== content.text.charCodeAt(units) ||
            (unit === OBJECT_UNIT && !isSameObject(buffer, start + chars, content, units))
        ) {
            break;
        }

        chars += isLowSurrogate(unit) ? 0 : 1;
        units += 1;
    }

    return units > 0 && isHighSurrogate(held.charCodeAt(units - 1))
        ? { units: units - 1, chars: chars - 1 }
        : { units, chars };
};

/** Measures the end of `held`, the text of `buffer` up to `end`, that `content` already holds, within `limit` units. */
const matchEnd = (buffer: Gtk.TextBuffer, end: number, held: string, content: InlineText, limit: number): Match => {
    let units = 0;
    let chars = 0;

    while (units < limit) {
        const index = content.text.length - 1 - units;
        const unit = held.charCodeAt(held.length - 1 - units);

        if (
            unit !== content.text.charCodeAt(index) ||
            (unit === OBJECT_UNIT && !isSameObject(buffer, end - chars - 1, content, index))
        ) {
            break;
        }

        chars += isLowSurrogate(unit) ? 0 : 1;
        units += 1;
    }

    return units > 0 && isLowSurrogate(held.charCodeAt(held.length - units))
        ? { units: units - 1, chars }
        : { units, chars };
};

/** Returns the edit that makes the characters of `buffer` from `start` to `end` hold `content`, or null if they do. */
const diffContent = (buffer: Gtk.TextBuffer, start: number, end: number, content: InlineText): ContentEdit | null => {
    const held = buffer.getSlice(buffer.getIterAtOffset(start), buffer.getIterAtOffset(end), true);
    const head = matchStart(buffer, start, held, content);
    const tail = matchEnd(buffer, end, held, content, Math.min(held.length, content.text.length) - head.units);

    if (held.length === content.text.length && head.units + tail.units === held.length) {
        return null;
    }

    return {
        start: start + head.chars,
        end: end - tail.chars,
        content,
        from: head.units,
        to: content.text.length - tail.units,
    };
};

const insertObject = (buffer: Gtk.TextBuffer, offset: number, object: InlineObject): void => {
    if (object instanceof Gtk.TextChildAnchor) {
        buffer.insertChildAnchor(buffer.getIterAtOffset(offset), object);
        placedAnchors.add(object);
    } else {
        buffer.insertPaintable(buffer.getIterAtOffset(offset), object);
    }
};

/** Applies `edit`, inserting its content from the end so each piece goes in at the same offset. */
const applyEdit = (buffer: Gtk.TextBuffer, { start, end, content, from, to }: ContentEdit): void => {
    buffer.delete(buffer.getIterAtOffset(start), buffer.getIterAtOffset(end));
    let pieceEnd = to;

    for (const [index, object] of [...content.objects].filter(([at]) => at >= from && at < to).reverse()) {
        buffer.insert(buffer.getIterAtOffset(start), content.text.slice(index + 1, pieceEnd), -1);
        insertObject(buffer, start, object);
        pieceEnd = index;
    }

    buffer.insert(buffer.getIterAtOffset(start), content.text.slice(from, pieceEnd), -1);
};

/**
 * Makes `buffer` hold `runs`, writing only the characters that differ from what it holds, so the cursor, the selection
 * and the tags on the rest stay. The write replaces the buffer's undo history, as a `text` write does; when the buffer
 * already holds the runs, such as the text the user typed, nothing is written. Returns the ranges of the text written.
 */
const writeRuns = (buffer: Gtk.TextBuffer, runs: BufferRun[]): CharRange[] => {
    const edits: ContentEdit[] = [];
    const written: CharRange[] = [];
    let start = 0;

    for (const run of runs) {
        const end = run.anchor === null ? buffer.getCharCount() : buffer.getIterAtChildAnchor(run.anchor).getOffset();
        const edit = diffContent(buffer, start, end, run);

        if (edit !== null) {
            edits.push(edit);
            written.push({ start: run.start + edit.start - start, end: run.end - end + edit.end });
        }

        start = end + 1;
    }

    if (edits.length > 0) {
        buffer.beginIrreversibleAction();

        for (const edit of edits.reverse()) {
            applyEdit(buffer, edit);
        }

        buffer.endIrreversibleAction();
    }

    return written;
};

/**
 * Writes `text` to `buffer`, changing only the characters that differ from what it holds, and returns that change, or
 * null when the buffer already holds `text`.
 */
const replaceBufferText = (buffer: Gtk.TextBuffer, text: string): TextChange | null => {
    const edit = diffContent(buffer, 0, buffer.getCharCount(), { text, objects: new Map() });

    if (edit !== null) {
        applyEdit(buffer, edit);
    }

    holdText(buffer, text);

    return edit === null
        ? null
        : { start: edit.start, end: edit.end, length: charLength(text.slice(edit.from, edit.to)) };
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
const coversExactly = (buffer: Gtk.TextBuffer, tag: Gtk.TextTag, { start, end }: CharRange): boolean => {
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

const touches = (range: CharRange, other: CharRange): boolean => range.start <= other.end && other.start <= range.end;

/**
 * Makes the tag of `laidOut` cover its range. GTK moves a tag with the text around it, so when nothing but GTKX has
 * edited the buffer since its last write, a tag still in the table whose range is unchanged and touches none of the
 * text this write changed already covers it. Any other tag is read back and corrected.
 */
const applyTagRange = (
    buffer: Gtk.TextBuffer,
    table: Gtk.TextTagTable,
    laidOut: LaidOutTag,
    mayHaveMoved: boolean,
): void => {
    const tag = laidOut.node.object;

    if (!(tag instanceof Gtk.TextTag)) {
        return;
    }

    const previous = tagTables.get(tag) === table ? writtenTagRanges.get(tag) : undefined;
    ensureTag(table, laidOut.node);
    writtenTagRanges.set(tag, laidOut);

    if (!mayHaveMoved && previous?.start === laidOut.start && previous.end === laidOut.end) {
        return;
    }

    if (!coversExactly(buffer, tag, laidOut)) {
        buffer.removeTag(tag, buffer.getStartIter(), buffer.getEndIter());
        buffer.applyTag(tag, buffer.getIterAtOffset(laidOut.start), buffer.getIterAtOffset(laidOut.end));
    }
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

    if (!editedBuffers.has(buffer)) {
        buffer.connect("changed", () => {
            editedBuffers.set(buffer, true);
        });
    }

    const isEdited = editedBuffers.get(buffer) !== false;

    applyMutation(() => {
        const written = writeRuns(buffer, layout.runs);

        for (const anchor of layout.anchors) {
            attachAnchoredWidget(node.bufferView, anchor);
        }

        const table = buffer.getTagTable();

        for (const tag of layout.tags) {
            applyTagRange(buffer, table, tag, isEdited || written.some((range) => touches(range, tag)));
        }

        for (const mark of layout.marks) {
            placeMark(buffer, mark.node, mark.offset);
        }
    });

    editedBuffers.set(buffer, false);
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

const flushTextHosts = (): void => {
    drain(dirtyHosts, (host) => {
        if (host.contentKind === "label") {
            rebuildLabel(host);
        } else if (host.contentKind === "buffer") {
            syncBuffer(host);
        }
    });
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
    flushTextHosts,
};
