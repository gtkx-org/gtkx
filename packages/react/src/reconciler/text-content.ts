import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    charsIn,
    type InlineObject,
    type InlineText,
    joinContent,
    OBJECT_CHAR,
    plainContent,
    skipChars,
    sliceContent,
    type TextChange,
} from "./text-diff.js";

type WrittenContent = { content: InlineText; length: number; head: number; tail: number };

const placedAnchors: WeakSet<Gtk.TextChildAnchor> = new WeakSet();
const writtenContents: WeakMap<Gtk.TextBuffer, WrittenContent> = new WeakMap();

const isPlacedAnchor = (object: GObject.Object): object is Gtk.TextChildAnchor =>
    object instanceof Gtk.TextChildAnchor && placedAnchors.has(object);

const placeAnchor = (buffer: Gtk.TextBuffer, iter: Gtk.TextIter, anchor: Gtk.TextChildAnchor): void => {
    buffer.insertChildAnchor(iter, anchor);
    placedAnchors.add(anchor);
};

const bufferSlice = (buffer: Gtk.TextBuffer): string =>
    buffer.getSlice(buffer.getStartIter(), buffer.getEndIter(), true);

const readContent = (buffer: Gtk.TextBuffer, start: number, end: number): InlineText => {
    const text = buffer.getSlice(buffer.getIterAtOffset(start), buffer.getIterAtOffset(end), true);
    const objects: Map<number, InlineObject> = new Map();
    let offset = start;
    let read = 0;

    for (let index = text.indexOf(OBJECT_CHAR); index !== -1; index = text.indexOf(OBJECT_CHAR, index + 1)) {
        offset += charsIn(text, read, index);
        read = index;
        const iter = buffer.getIterAtOffset(offset);
        const object = iter.getPaintable() ?? iter.getChildAnchor();

        if (object !== null) {
            objects.set(index, object);
        }
    }

    return { text, objects };
};

const trackContent = (buffer: Gtk.TextBuffer): WrittenContent => {
    const written: WrittenContent = { content: plainContent(""), length: 0, head: 0, tail: 0 };

    const recordEdit = (start: number, end: number): void => {
        written.head = Math.min(written.head, start);
        written.tail = Math.min(written.tail, buffer.getCharCount() - end);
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

    return written;
};

const writtenContentFor = (buffer: Gtk.TextBuffer): WrittenContent =>
    writtenContents.getOrInsertComputed(buffer, trackContent);

const findOutsideChange = (buffer: Gtk.TextBuffer): TextChange | null => {
    const { length, head, tail } = writtenContentFor(buffer);

    return head === Infinity ? null : { start: head, end: length - tail, length: buffer.getCharCount() - head - tail };
};

const readChange = (buffer: Gtk.TextBuffer, { start, length }: TextChange, replaced: InlineText): InlineText[] => {
    const parts: InlineText[] = [];
    let from = start;

    for (const anchor of replaced.objects.values()) {
        if (isPlacedAnchor(anchor) && !anchor.getDeleted()) {
            const offset = buffer.getIterAtChildAnchor(anchor).getOffset();
            parts.push(readContent(buffer, from, offset), { text: OBJECT_CHAR, objects: new Map([[0, anchor]]) });
            from = offset + 1;
        }
    }

    return [...parts, readContent(buffer, from, start + length)];
};

const readHeldContent = (buffer: Gtk.TextBuffer, change: TextChange | null): InlineText => {
    const { content } = writtenContentFor(buffer);

    if (change === null) {
        return content;
    }

    const from = skipChars(content.text, 0, change.start);
    const to = skipChars(content.text, from, change.end - change.start);

    return joinContent([
        sliceContent(content, 0, from),
        ...readChange(buffer, change, sliceContent(content, from, to)),
        sliceContent(content, to, content.text.length),
    ]);
};

const holdContent = (buffer: Gtk.TextBuffer, { text, objects }: InlineText): void => {
    const written = writtenContentFor(buffer);
    const content: InlineText = { text, objects };
    const length = buffer.getCharCount();

    written.content =
        bufferSlice(buffer) === text ? content : joinContent(readChange(buffer, { start: 0, end: 0, length }, content));

    written.length = length;
    written.head = Infinity;
    written.tail = Infinity;
};

export { isPlacedAnchor, placeAnchor, bufferSlice, readContent, findOutsideChange, readHeldContent, holdContent };
