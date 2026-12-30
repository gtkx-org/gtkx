import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { applyWrite } from "./signals.js";
import { diffText, type TextChange, type TextEdit } from "./text-diff.js";

type CursorPlace = { text: string; offset: number };

const lostPlaces: WeakMap<GObject.Object, { stood: CursorPlace; left: CursorPlace }> = new WeakMap();
const LETTER_OR_DIGIT = /[\p{L}\p{M}\p{N}]/u;
const EDITABLE_CURSOR_PROPS = ["cursor-position", "selection-bound"];
const BUFFER_CURSOR_PROPS = ["cursor-position", "has-selection"];

const movedOffset = (offset: number, { start, end, length }: TextChange): number => {
    if (offset <= start) {
        return offset;
    }

    return offset >= end ? offset - end + start + length : Math.min(offset, start + length);
};

const isLetterOrDigit = (char: string): boolean => LETTER_OR_DIGIT.test(char);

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

const losesCursor = (offset: number, edit: TextEdit): boolean =>
    movedCursor(movedCursor(offset, edit), {
        start: edit.start,
        end: edit.start + edit.length,
        length: edit.end - edit.start,
        removed: edit.inserted,
        inserted: edit.removed,
    }) !== offset;

const followCursor = (
    object: GObject.Object,
    place: CursorPlace,
    after: string,
    edits: readonly TextEdit[],
): number => {
    const lost = lostPlaces.get(object);
    const isLost = lost?.left.text === place.text && lost.left.offset === place.offset;
    const stood = isLost ? lost.stood : place;
    const changes = isLost ? diffText(stood.text, after) : edits;
    const offset = changes.reduceRight(movedCursor, stood.offset);

    if (changes.some((edit) => losesCursor(stood.offset, edit))) {
        lostPlaces.set(object, { stood, left: { text: after, offset } });
    } else {
        lostPlaces.delete(object);
    }

    return offset;
};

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

const keepingEditableSelection = (editable: Gtk.Editable, write: () => void): void => {
    const holder = cursorHolder(editable);
    const cursor = holder.cursorPosition;
    const bound = holder.selectionBound;
    const before = editable.text;

    movingCursor(editable, EDITABLE_CURSOR_PROPS, () => {
        write();
        const after = editable.text;
        const edits = diffText(before, after);

        if (cursor === bound) {
            holder.setPosition(followCursor(editable, { text: before, offset: cursor }, after, edits));
        } else {
            holder.selectRegion(edits.reduceRight(movedCursor, bound), edits.reduceRight(movedCursor, cursor));
        }
    });
};

const writeEditableText = (editable: Gtk.Editable, text: string): void => {
    keepingEditableSelection(editable, () => {
        editable.text = text;
    });
};

const bufferSlice = (buffer: Gtk.TextBuffer): string =>
    buffer.getSlice(buffer.getStartIter(), buffer.getEndIter(), true);

const keepingBufferSelection = (
    buffer: Gtk.TextBuffer,
    edits: readonly TextEdit[],
    isTyped: boolean,
    write: () => void,
): void => {
    const cursor = buffer.cursorPosition;
    const bound = buffer.getIterAtMark(buffer.getSelectionBound()).getOffset();
    const isCollapsed = cursor === bound;
    const isEdited = isTyped && edits.some((edit) => losesCursor(cursor, edit));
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

const movingBufferCursor = (buffer: Gtk.TextBuffer, move: () => void): void => {
    movingCursor(buffer, BUFFER_CURSOR_PROPS, move);
};

export { keepingEditableSelection, writeEditableText, keepingBufferSelection, movingBufferCursor };
