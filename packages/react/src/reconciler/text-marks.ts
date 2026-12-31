import * as Gtk from "@gtkx/gi/gtk";
import type { ElementNode } from "./node.js";
import type { TextChange } from "./text-diff.js";
import { applyMutation } from "./signals.js";
import { movedRange } from "./text-tags.js";

type LaidOutMark = { node: ElementNode; offset: number };
type MarkOffsets = Map<Gtk.TextMark, number>;

const writtenOffsets: WeakMap<Gtk.TextBuffer, MarkOffsets> = new WeakMap();

const trackMarks = (buffer: Gtk.TextBuffer): MarkOffsets => {
    const offsets: MarkOffsets = new Map();

    buffer.connect("mark-set", (_location, mark) => {
        offsets.delete(mark);
    });

    buffer.connect("mark-deleted", (mark) => {
        offsets.delete(mark);
    });

    return offsets;
};

const isInPlace = (written: number, offset: number, changes: readonly TextChange[]): boolean => {
    const { start, isExact } = changes.reduceRight(movedRange, { start: written, end: written, isExact: true });

    return isExact && start === offset;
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

const placeMark = (buffer: Gtk.TextBuffer, mark: Gtk.TextMark, offset: number): void => {
    const iter = buffer.getIterAtOffset(offset);

    if (mark.getBuffer() === null) {
        buffer.addMark(mark, iter);
    } else {
        buffer.moveMark(mark, iter);
    }
};

const placeMarks = (buffer: Gtk.TextBuffer, marks: readonly LaidOutMark[], changes: readonly TextChange[]): void => {
    if (marks.length === 0) {
        return;
    }

    const written = writtenOffsets.getOrInsertComputed(buffer, trackMarks);

    for (const { node, offset } of marks) {
        const mark = node.object;

        if (mark instanceof Gtk.TextMark) {
            const before = written.get(mark);

            if (before === undefined || !isInPlace(before, offset, changes)) {
                placeMark(buffer, mark, offset);
            }

            written.set(mark, offset);
        }
    }
};

export { releaseMark, placeMarks, type LaidOutMark };
