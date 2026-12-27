import { defaultPropName } from "@gtkx/config/elements";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { drain, indexBeforeOrEnd } from "@gtkx/utils";
import { isValidElement } from "react";
import { future } from "virtual:gtkx-config";
import type { ContentChild, ContentKind, ElementNode, Instance, ParentNode, TextNode } from "./node.js";
import type { Props } from "./registry.js";
import { applyAccessibleProps } from "../utils/accessible-props.js";
import { runCommitWork, runPropWrite } from "./commit-errors.js";
import { ELEMENT_KIND, isBoundaryHidden, isUncommitted, TEXT_KIND } from "./node.js";
import { applyMutation, applyPlacement, applyWrite, connectHandler, moveSignalTarget } from "./signals.js";

type InlineObject = Gdk.Paintable | Gtk.TextChildAnchor;

/** Text in which each object a buffer embeds stands at an object replacement character, keyed by its index. */
type InlineText = { text: string; objects: Map<number, InlineObject> };

/** Character offsets in a buffer, from `start` to `end`. */
type CharRange = { start: number; end: number };

/** A write that replaced the characters of a text from `start` to `end` with `length` others. */
type TextChange = CharRange & { length: number };

/** A change of a text that `removed` characters from it and `inserted` others in their place. */
type TextEdit = TextChange & { removed: string; inserted: string };

/** A cursor `offset` characters into `text`. */
type CursorPlace = { text: string; offset: number };

/**
 * Content a buffer holds from `start` to `end` and up to `anchor`, an anchor already in the buffer that stays where it
 * is, or up to its end when `anchor` is null.
 */
type BufferRun = InlineText & CharRange & { anchor: Gtk.TextChildAnchor | null };

type LaidOutTag = CharRange & { node: ElementNode; tag: Gtk.TextTag };

/** Characters a tag covers, or, unless `isExact`, the characters it may still cover some of after they changed. */
type HeldRange = CharRange & { isExact: boolean };

/**
 * A tag in `table` that the elements in `holders` have: one element, or every one with the tag's name. It has the style
 * of the last of them, whose props were `props` when they were written to the tag.
 */
type HeldTag = { tag: Gtk.TextTag; table: Gtk.TextTagTable; holders: Set<ElementNode>; props: Props };

/** Writes the props of an element that differ from `prev`, those its object has, to its object. */
type PropsWriter = (node: ElementNode, prev: Props) => void;

/** A tag inside another one, whose style wins there. */
type NestedTag = { tag: Gtk.TextTag; around: Gtk.TextTag };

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
type ContentEdit = Span & TextEdit;

/** A line that a span holds in both texts, linked to the line kept before it. */
type SharedLine = Pick<Span, "heldFrom" | "heldTo" | "from" | "to"> & { link: SharedLine | null };

type Match = { units: number; chars: number };

/**
 * What a buffer held when GTKX last wrote its content children: `length` characters, with each tag on its ranges.
 * Nothing but GTKX, such as typing, an undo or the app's own calls, has changed the first `head` or the last `tail` of
 * them since. Both are infinite until something does.
 */
type WrittenContent = { length: number; tagRanges: Map<Gtk.TextTag, CharRange[] | null>; head: number; tail: number };

const dirtyHosts: Set<ElementNode> = new Set();
const anchorMoveHosts: Set<ElementNode> = new Set();
const refusedHosts: Set<ElementNode> = new Set();
const heldTags: WeakMap<GObject.Object, HeldTag> = new WeakMap();
const changedTags: Set<HeldTag> = new Set();
const placedAnchors: WeakSet<Gtk.TextChildAnchor> = new WeakSet();
const writtenContents: WeakMap<Gtk.TextBuffer, WrittenContent> = new WeakMap();
/**
 * The text each buffer held when GTKX last wrote or read its `text`, or null once anything else changed it since. GTK
 * reports every change to a buffer's text with `changed`.
 */
const heldTexts: WeakMap<Gtk.TextBuffer, string | null> = new WeakMap();
/**
 * Where the cursor of an editable or an edited buffer `stood` before the writes that took the text around it, such as
 * one that restores the text the user edited, and where the last of them `left` it.
 */
const lostPlaces: WeakMap<GObject.Object, { stood: CursorPlace; left: CursorPlace }> = new WeakMap();
/** The buffers that the user edited since GTKX last wrote to them. */
const editedBuffers: WeakSet<Gtk.TextBuffer> = new WeakSet();
/** The buffers whose last user action GTKX keeps open until React commits what the handlers of that edit rendered. */
const openActions: Set<Gtk.TextBuffer> = new Set();
/** The buffers whose text an undo or a redo changed in the event that React has yet to commit. */
const undoneBuffers: Set<Gtk.TextBuffer> = new Set();
const TEXT_CONTENT_KINDS: Set<ContentKind> = new Set(["label", "buffer", "tag"]);
const LETTER_OR_DIGIT = /[\p{L}\p{M}\p{N}]/u;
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

/** The edit that turns `before` into `after`: the characters between those both start with and those both end with. */
const textEdit = (before: string, after: string): TextEdit => {
    const limit = Math.min(before.length, after.length);
    let head = 0;
    let tail = 0;

    while (head < limit && before.charCodeAt(head) === after.charCodeAt(head)) {
        head += 1;
    }

    head -= isHighSurrogate(before.charCodeAt(head - 1)) ? 1 : 0;

    while (
        tail < limit - head &&
        before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)
    ) {
        tail += 1;
    }

    tail -= isLowSurrogate(before.charCodeAt(before.length - tail)) ? 1 : 0;

    const start = charsIn(before, 0, head);
    const removed = before.slice(head, before.length - tail);
    const inserted = after.slice(head, after.length - tail);

    return { start, end: start + charLength(removed), length: charLength(inserted), removed, inserted };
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

const isLetterOrDigit = (char: string): boolean => LETTER_OR_DIGIT.test(char);

/** The offset in `chars` after the letters and digits of `followed`, in either case, or null unless it starts with them. */
const offsetAfterLetters = (followed: readonly string[], chars: readonly string[]): number | null => {
    let offset = 0;

    for (const letter of followed.filter(isLetterOrDigit)) {
        while (offset < chars.length && !isLetterOrDigit(chars[offset] ?? "")) {
            offset += 1;
        }

        if (chars[offset]?.toLowerCase() !== letter.toLowerCase()) {
            return null;
        }

        offset += 1;
    }

    return offset;
};

/**
 * Where a cursor at `offset` goes once `edit` is made. A handler that formats a text adds, removes and moves the
 * separators between its letters and digits, so a cursor inside the replaced characters stays after those it followed,
 * and after the separators it followed when the new text has them there too, or else before those that followed it.
 */
const movedCursor = (offset: number, edit: TextEdit): number => {
    const { start, end } = edit;

    if (offset <= start || offset >= end) {
        return movedOffset(offset, edit);
    }

    const removed = [...edit.removed];
    const inserted = [...edit.inserted];
    const before = removed.slice(0, offset - start);
    const fromStart = offsetAfterLetters(before, inserted);

    if (fromStart !== null) {
        const separators = before.slice(before.findLastIndex(isLetterOrDigit) + 1);
        const mismatch = separators.findIndex((char, index) => char !== inserted[fromStart + index]);

        return start + fromStart + (mismatch === -1 ? separators.length : mismatch);
    }

    const fromEnd = offsetAfterLetters(removed.slice(offset - start).reverse(), inserted.toReversed());

    return fromEnd === null ? movedOffset(offset, edit) : start + inserted.length - fromEnd;
};

/** Whether undoing `edit` would leave a cursor that it moves from `offset` at another one. */
const losesCursor = (offset: number, edit: TextEdit): boolean =>
    movedCursor(movedCursor(offset, edit), {
        start: edit.start,
        end: edit.start + edit.length,
        length: edit.end - edit.start,
        removed: edit.inserted,
        inserted: edit.removed,
    }) !== offset;

/**
 * Returns where the cursor of `object`, at `place`, goes once `edits` have made its text `after`. Until something other
 * than GTKX moves the cursor or changes the text, writes that take the text around the cursor and bring it back leave
 * the cursor where it stood before them, as when a handler renders what the user typed after GTKX restored the old text.
 */
const followCursor = (
    object: GObject.Object,
    place: CursorPlace,
    after: string,
    edits: readonly TextEdit[],
): number => {
    const lost = lostPlaces.get(object);
    const isLost = lost?.left.text === place.text && lost.left.offset === place.offset;
    const stood = isLost ? lost.stood : place;
    const changes = isLost ? [textEdit(stood.text, after)] : edits;
    const offset = changes.reduceRight(movedCursor, stood.offset);

    if (changes.some((edit) => losesCursor(stood.offset, edit))) {
        lostPlaces.set(object, { stood, left: { text: after, offset } });
    } else {
        lostPlaces.delete(object);
    }

    return offset;
};

/**
 * Runs `move`, a write that moves the cursor of `object` on its way to where it leaves it, while the handlers of
 * `props`, the properties that report that cursor, don't run, then notifies each one `move` left at another value.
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
 * them, as {@link followCursor} and {@link movedCursor} place them. The cursor's handlers hear only where it ends.
 */
const keepingEditableSelection = (editable: Gtk.Editable, write: () => void): void => {
    const holder = cursorHolder(editable);
    const cursor = holder.cursorPosition;
    const bound = holder.selectionBound;
    const before = editable.text;

    movingCursor(editable, EDITABLE_CURSOR_PROPS, () => {
        write();
        const after = editable.text;
        const edit = textEdit(before, after);

        if (cursor === bound) {
            holder.setPosition(followCursor(editable, { text: before, offset: cursor }, after, [edit]));
        } else {
            holder.selectRegion(movedCursor(bound, edit), movedCursor(cursor, edit));
        }
    });
};

/** Writes `text` to `editable`, keeping its cursor and selection on the characters around them. */
const writeEditableText = (editable: Gtk.Editable, text: string): void => {
    keepingEditableSelection(editable, () => {
        editable.text = text;
    });
};

const bufferSlice = (buffer: Gtk.TextBuffer): string =>
    buffer.getSlice(buffer.getStartIter(), buffer.getEndIter(), true);

/**
 * Runs `write`, which makes `edits`, in the order they appear in `buffer`, keeping its cursor and selection on the
 * characters around them, as {@link followCursor} and {@link movedCursor} place them through each edit from the last.
 * The cursor's handlers hear only where it ends.
 */
const keepingBufferSelection = (buffer: Gtk.TextBuffer, edits: readonly TextEdit[], write: () => void): void => {
    const cursor = buffer.cursorPosition;
    const bound = buffer.getIterAtMark(buffer.getSelectionBound()).getOffset();
    const isCollapsed = cursor === bound;
    const isEdited = editedBuffers.delete(buffer) && edits.some((edit) => losesCursor(cursor, edit));
    const before = isCollapsed && (isEdited || lostPlaces.has(buffer)) ? bufferSlice(buffer) : null;

    movingCursor(buffer, BUFFER_CURSOR_PROPS, () => {
        write();
        const moved =
            before === null
                ? edits.reduceRight(movedCursor, cursor)
                : followCursor(buffer, { text: before, offset: cursor }, bufferSlice(buffer), edits);

        buffer.selectRange(
            buffer.getIterAtOffset(moved),
            buffer.getIterAtOffset(isCollapsed ? moved : edits.reduceRight(movedCursor, bound)),
        );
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
 * Throws when the moves of this commit put an anchor that the content of `host` holds past another, which GTK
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

/** Lays out the text of `host` again without `child`, which a boundary hides, or with it once the boundary reveals it. */
const syncContentVisibility = (host: ElementNode, child: ContentChild): void => {
    if (child.kind === ELEMENT_KIND && isBoundaryHidden(child)) {
        releaseTextResource(child);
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

/**
 * Gives `node` the tag that an element with its name has in `table`, or else puts its own `tag` there, in place of one
 * with the name that the app added.
 */
const holdTag = (table: Gtk.TextTagTable, node: ElementNode, tag: Gtk.TextTag): HeldTag => {
    const { name } = node.props;
    const existing = typeof name === "string" ? table.lookup(name) : null;
    const shared = existing === null ? undefined : heldTags.get(existing);

    if (shared !== undefined) {
        moveSignalTarget(node, shared.tag);

        return shared;
    }

    if (existing !== null) {
        table.remove(existing);
    }

    table.add(tag);
    const held: HeldTag = { tag, table, holders: new Set(), props: node.props };
    heldTags.set(tag, held);

    return held;
};

const releaseTag = (node: ElementNode): void => {
    const held = heldTags.get(node.object);

    if (held !== undefined) {
        held.holders.delete(node);
        changedTags.add(held);
    }
};

/**
 * Leaves the new props of `node` for {@link flushTextHosts} to write when it is a tag element in a buffer, as others may
 * share its tag. Returns whether it is one.
 */
const deferTagProps = (node: ElementNode): boolean => {
    const held = heldTags.get(node.object);

    if (held !== undefined) {
        changedTags.add(held);
    }

    return held !== undefined;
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
    if (node.contentKind === "tag") {
        releaseTag(node);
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
 * Lays out `anchor`, which the buffer holds. GTK takes an anchor only once, so it ends the run before it and stays where
 * it is.
 */
const keepAnchor = (layout: BufferLayout, anchor: Gtk.TextChildAnchor): void => {
    layout.run.anchor = anchor;
    layout.run.end = layout.offset;
    layout.offset += 1;
    layout.run = emptyRun(layout.offset);
    layout.runs.push(layout.run);
};

/**
 * Lays out the anchor element `node`: its paintable, or its anchor, which stays where it is when the buffer holds it
 * already, and is left out once GTK has deleted it from the buffer.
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
        keepAnchor(layout, anchor);
        layout.anchors.push(node);
    }
};

/** Lays out `nodes`. Of those a boundary hides, only the anchors that the buffer holds stay in it. */
const layOutContent = (layout: BufferLayout, nodes: ContentChild[]): void => {
    for (const child of nodes) {
        if (isBoundaryHidden(child)) {
            for (const anchor of placedAnchorsIn([child])) {
                keepAnchor(layout, anchor);
            }
        } else if (child.kind === TEXT_KIND) {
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

        return edit === null
            ? []
            : [
                  {
                      ...edit,
                      length: charsIn(content.text, edit.from, edit.to),
                      removed: held.slice(edit.heldFrom, edit.heldTo),
                      inserted: content.text.slice(edit.from, edit.to),
                  },
              ];
    });
};

/** Ends the user action that GTKX keeps open on `buffer`, if it does. */
const endUserAction = (buffer: Gtk.TextBuffer): void => {
    if (openActions.delete(buffer)) {
        applyWrite(TEXT_PROP, () => {
            buffer.endUserAction();
        });
    }
};

/** Keeps the user action that `buffer` is ending open, since GTK adds nothing to one that has ended. */
const keepUserAction = (buffer: Gtk.TextBuffer): void => {
    if (buffer.getEnableUndo()) {
        openActions.add(buffer);
        applyWrite(TEXT_PROP, () => {
            buffer.beginUserAction();
        });
    }
};

/**
 * Whether a buffer element with `props` renders the text of its buffer, through `text` or as children. An element holds
 * its children in a fragment, after its routed props, whether it is given any or not.
 */
const rendersText = (props: Props): boolean => {
    const children: unknown = Array.isArray(props.children) ? props.children.at(-1) : props.children;

    return props[TEXT_PROP] !== undefined || (isValidElement<Props>(children) && children.props.children !== undefined);
};

/**
 * Watches the undo history of the buffer of `node`. While the element renders the buffer's text, each user action stays
 * open until {@link settleHistory}, so the text React renders in answer to an edit joins it. Turning the history off
 * ends the action at once, as GTK cannot end one in a history that was turned off and on again. An undo or a redo keeps
 * its text, as {@link leavesUndoneText} says, unless GTKX restores the rendered text after every change.
 */
const watchHistory = (node: ElementNode): void => {
    const buffer = node.object;

    if (!(buffer instanceof Gtk.TextBuffer)) {
        return;
    }

    connectHandler(
        node,
        "history:end-user-action",
        "end-user-action",
        () => {
            if (rendersText(node.props)) {
                editedBuffers.add(buffer);
                keepUserAction(buffer);
            }
        },
        true,
    );
    connectHandler(
        node,
        "history:enable-undo",
        "notify::enable-undo",
        () => {
            endUserAction(buffer);
        },
        false,
    );

    for (const signal of ["undo", "redo"]) {
        connectHandler(
            node,
            `history:${signal}`,
            signal,
            () => {
                if (node.props[TEXT_PROP] === undefined || !future.v3ControlledRestore) {
                    undoneBuffers.add(buffer);
                }
            },
            false,
        );
    }
};

/** Whether an edit, an undo or a redo waits for {@link settleHistory}. */
const hasUnsettledHistory = (): boolean => openActions.size > 0 || undoneBuffers.size > 0;

/** Ends the user actions that GTKX keeps open. Call it once React has committed the updates that the event caused. */
const settleHistory = (): void => {
    for (const buffer of openActions) {
        endUserAction(buffer);
    }

    undoneBuffers.clear();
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

/** Whether `edit` adds or removes an object, which GTK's undo history does not record. */
const editsObject = ({ removed, inserted }: ContentEdit): boolean =>
    removed.includes(OBJECT_CHAR) || inserted.includes(OBJECT_CHAR);

/**
 * Whether `buffer` stays as an undo or a redo left it, without the `edits` that would make it hold what the handlers
 * rendered for that text. They differ after an edit that a handler refused, which stays in the buffer until the
 * rendered text changes, and a write would clear the history.
 */
const leavesUndoneText = (buffer: Gtk.TextBuffer, edits: readonly ContentEdit[]): boolean =>
    undoneBuffers.has(buffer) && edits.length > 0 && !edits.some(editsObject);

/**
 * Applies `edits`, in the order they appear in the buffer, from the last, so each finds its characters in place. Those
 * that answer a user action join it, so one undo takes back both. Any others, and those that add or remove an object,
 * clear the undo history, as GTK's own `set_text` does.
 */
const applyEdits = (buffer: Gtk.TextBuffer, edits: readonly ContentEdit[]): void => {
    const isAnswer = openActions.has(buffer) && !edits.some(editsObject);

    if (!isAnswer) {
        endUserAction(buffer);
        buffer.beginIrreversibleAction();
    }

    for (const edit of edits.toReversed()) {
        applyEdit(buffer, edit);
    }

    if (!isAnswer) {
        buffer.endIrreversibleAction();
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
 * does, it keeps the cursor and the selection, except that the first text of an empty buffer leaves the cursor after
 * it. The handlers of the other properties it changes run after the commit.
 */
const writeEdits = (node: ElementNode, buffer: Gtk.TextBuffer, edits: ContentEdit[]): void => {
    if (edits.length === 0) {
        return;
    }

    const write = (): void => {
        applyEdits(buffer, edits);
    };
    const isEmpty = buffer.getCharCount() === 0;

    applyPlacement(node, () => {
        applyWrite(TEXT_PROP, () => {
            if (isEmpty) {
                movingCursor(buffer, BUFFER_CURSOR_PROPS, write);
            } else {
                keepingBufferSelection(buffer, edits, write);
            }
        });
    });
};

/**
 * Writes `text` to `buffer`, changing only the characters that differ from what it holds and keeping its cursor and
 * selection on the characters around them, unless the buffer keeps what an undo or a redo left there.
 */
const replaceBufferText = (buffer: Gtk.TextBuffer, text: string): void => {
    const edits = diffContent(buffer, 0, buffer.getCharCount(), { text, objects: new Map() });

    if (leavesUndoneText(buffer, edits)) {
        return;
    }

    keepingBufferSelection(buffer, edits, () => {
        applyEdits(buffer, edits);
    });
    holdText(buffer, text);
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
        content.tagRanges.set(tag, null);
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

/** Adds `range` to `ranges`, the last of which ends before it or within it. */
const addRange = <R extends CharRange>(ranges: R[], range: R): void => {
    const last = ranges.at(-1);

    if (last !== undefined && range.start <= last.end) {
        last.end = Math.max(last.end, range.end);
    } else if (range.start < range.end) {
        ranges.push(range);
    }
};

/** The characters of `ranges` that are in none of `others`. Both are in order. */
const rangesOutside = (ranges: readonly CharRange[], others: readonly CharRange[]): CharRange[] => {
    const outside: CharRange[] = [];
    let index = 0;

    for (const { start, end } of ranges) {
        let from = start;
        let other = others[index];

        while (other !== undefined && other.start < end) {
            if (from < other.start) {
                outside.push({ start: from, end: other.start });
            }

            from = Math.max(from, other.end);

            if (other.end > end) {
                break;
            }

            index += 1;
            other = others[index];
        }

        if (from < end) {
            outside.push({ start: from, end });
        }
    }

    return outside;
};

/** The characters of `buffer` from `start` to `end` that `tag` covers. */
const readTagRanges = (buffer: Gtk.TextBuffer, tag: Gtk.TextTag, { start, end }: CharRange): CharRange[] => {
    const ranges: CharRange[] = [];
    const iter = buffer.getIterAtOffset(start);
    let isTagged = iter.hasTag(tag);
    let offset = start;

    while (offset < end) {
        const from = offset;
        offset = iter.forwardToTagToggle(tag) ? Math.min(iter.getOffset(), end) : end;

        if (isTagged) {
            ranges.push({ start: from, end: offset });
        }

        isTagged = !isTagged;
    }

    return ranges;
};

/**
 * Where the characters of `range` lie once `change` is made. When it touches them, the tag they have may cover any part
 * of them and of the text it wrote.
 */
const movedRange = (range: HeldRange, { start, end, length }: TextChange): HeldRange => {
    if (range.end < start) {
        return range;
    }

    const shift = length - end + start;

    return range.start > end
        ? { ...range, start: range.start + shift, end: range.end + shift }
        : { start: Math.min(range.start, start), end: Math.max(range.end, end) + shift, isExact: false };
};

/**
 * The characters of `buffer` that `tag` covers. GTK moves a tag with the text around it, so the ranges `written` holds
 * for the tag and `changes`, those made since with the latest first, tell where it is. Only what they touch, or a tag
 * that something other than GTKX applied or removed since, is read back.
 */
const currentTagRanges = (
    buffer: Gtk.TextBuffer,
    tag: Gtk.TextTag,
    written: WrittenContent,
    changes: readonly TextChange[],
): CharRange[] => {
    const ranges = written.tagRanges.get(tag) ?? null;

    if (ranges === null) {
        return readTagRanges(buffer, tag, { start: 0, end: buffer.getCharCount() });
    }

    const held: HeldRange[] = [];

    for (const range of ranges) {
        addRange(held, changes.reduceRight(movedRange, { ...range, isExact: true }));
    }

    return held.flatMap((range) => (range.isExact ? range : readTagRanges(buffer, tag, range)));
};

/** Makes `tag` cover `ranges` instead of `current`, writing only what differs. */
const applyTagRanges = (
    buffer: Gtk.TextBuffer,
    tag: Gtk.TextTag,
    ranges: readonly CharRange[],
    current: readonly CharRange[],
): void => {
    for (const { start, end } of rangesOutside(current, ranges)) {
        buffer.removeTag(tag, buffer.getIterAtOffset(start), buffer.getIterAtOffset(end));
    }

    for (const { start, end } of rangesOutside(ranges, current)) {
        buffer.applyTag(tag, buffer.getIterAtOffset(start), buffer.getIterAtOffset(end));
    }
};

/**
 * Ranks each tag above those around it. GTK ranks a tag once for the whole buffer, and raising one lowers others, so this
 * goes on until all are in order, or gives up on tags nested both ways round.
 */
const rankNestedTags = (nested: readonly NestedTag[]): void => {
    let isRanked = false;

    for (let pass = 0; pass < nested.length && !isRanked; pass += 1) {
        isRanked = true;

        for (const { tag, around } of nested) {
            const priority = around.getPriority();

            if (tag.getPriority() < priority) {
                tag.setPriority(priority);
                tag.changed(true);
                isRanked = false;
            }
        }
    }
};

/** The distinct pairs of a tag and the one right around it among `tags`. */
const nestedTags = (tags: readonly LaidOutTag[]): NestedTag[] => {
    const nested: Map<Gtk.TextTag, Set<Gtk.TextTag>> = new Map();

    for (const { node, tag } of tags) {
        const around = parentElement(node)?.object;

        if (around instanceof Gtk.TextTag && around !== tag) {
            nested.getOrInsertComputed(tag, () => new Set()).add(around);
        }
    }

    return [...nested].flatMap(([tag, arounds]) => [...arounds].map((around) => ({ tag, around })));
};

/** Puts the tag of each element of `tags` in the table of `buffer`, where elements with the same name share one. */
const holdTags = (buffer: Gtk.TextBuffer, tags: readonly LaidOutTag[], written: WrittenContent): void => {
    const table = buffer.getTagTable();
    let isSharing = false;

    for (const laidOut of tags) {
        const { node, tag } = laidOut;
        const held = heldTags.get(tag) ?? holdTag(table, node, tag);

        if (held.holders.size === 0 && held.tag === tag) {
            written.tagRanges.set(tag, []);
        }

        isSharing ||= held.tag !== tag;
        laidOut.tag = held.tag;
        held.holders.delete(node);
        held.holders.add(node);
        changedTags.add(held);
    }

    if (isSharing) {
        rankNestedTags(nestedTags(tags));
    }
};

/**
 * The characters of the buffer that each tag should cover: those of its elements among `tags`, or none for a tag of
 * `written` that only elements of another buffer have now.
 */
const laidOutRanges = (tags: readonly LaidOutTag[], written: WrittenContent): Map<Gtk.TextTag, CharRange[]> => {
    const tagRanges: Map<Gtk.TextTag, CharRange[]> = new Map();

    for (const { tag, start, end } of tags) {
        addRange(
            tagRanges.getOrInsertComputed(tag, () => []),
            { start, end },
        );
    }

    for (const tag of written.tagRanges.keys()) {
        if ((heldTags.get(tag)?.holders.size ?? 0) > 0) {
            tagRanges.getOrInsertComputed(tag, () => []);
        }
    }

    return tagRanges;
};

/** Gives a tag the props of its last element, or takes it out of its table when it has no element any more. */
const settleTag = (held: HeldTag, writeProps: PropsWriter): void => {
    const { tag, table, holders, props } = held;
    const last = [...holders].at(-1);

    if (last === undefined) {
        applyMutation(() => {
            table.remove(tag);
        });
        heldTags.delete(tag);
    } else if (last.props !== props) {
        held.props = last.props;
        runCommitWork(last, (node) => {
            writeProps(node, props);
        });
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

    const placed = layout.runs.flatMap(({ anchor }) => (anchor === null ? [] : [anchor]));

    if (!isInBufferOrder(buffer, placed)) {
        throw anchorOrderError();
    }

    const written = writtenContents.getOrInsertComputed(buffer, trackContent);
    const change = outsideChange(buffer, written);
    const edits = diffRuns(buffer, layout.runs);

    if (leavesUndoneText(buffer, edits)) {
        return;
    }

    const changes = [...edits, change];
    writeEdits(node, buffer, edits);

    applyMutation(() => {
        for (const anchor of layout.anchors) {
            attachAnchoredWidget(node.bufferView, anchor);
        }

        holdTags(buffer, layout.tags, written);
        const tagRanges = laidOutRanges(layout.tags, written);

        for (const [tag, ranges] of tagRanges) {
            applyTagRanges(buffer, tag, ranges, currentTagRanges(buffer, tag, written, changes));
        }

        written.tagRanges = tagRanges;

        for (const mark of layout.marks) {
            placeMark(buffer, mark.node, mark.offset);
        }
    });

    written.length = buffer.getCharCount();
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

    const text = node.content
        .map((child) => (child.kind === TEXT_KIND && !isBoundaryHidden(child) ? child.text : ""))
        .join("");
    runPropWrite(label, "label", text, () => {
        applyWrite("label", () => {
            label.setLabel(text);
        });
    });
    applyAccessibleProps(label, null, node.props);
};

const syncTextHost = (host: ElementNode): void => {
    if (host.contentKind === "label") {
        rebuildLabel(host);
    } else if (host.contentKind === "buffer") {
        syncBuffer(host);
    }
};

/**
 * Brings the text of every label and buffer whose content changed up to date, and then the props of the tags, which
 * `writeProps` writes.
 */
const flushTextHosts = (writeProps: PropsWriter): void => {
    drain(dirtyHosts, (host) => {
        if (!refusedHosts.has(host)) {
            runCommitWork(host, syncTextHost);
        }
    });
    refusedHosts.clear();
    anchorMoveHosts.clear();
    drain(changedTags, (held) => {
        settleTag(held, writeProps);
    });
};

export {
    TEXT_PROP,
    charLength,
    textRestrictionError,
    heldText,
    hasSameText,
    watchHistory,
    hasUnsettledHistory,
    settleHistory,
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
    syncContentVisibility,
    deferTagProps,
    validateContentMix,
    validateAnchorMoves,
    flushTextHosts,
};
