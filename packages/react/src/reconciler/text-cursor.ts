import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import { getObjectProperty } from "@gtkx/runtime/internal";
import { applyWrite } from "./signals.js";
import { bufferSlice } from "./text-content.js";
import { type ContentEdit, diffLines, diffText, splitEdit, type TextChange, type TextEdit } from "./text-diff.js";

type CursorPlace = { text: string; offset: number };
type WeighedChar = { char: string; cost: number };
type EditableWriter = { edit: (edit: TextEdit) => void; replace: () => void };

const lostPlaces: WeakMap<GObject.Object, { stood: CursorPlace; left: CursorPlace }> = new WeakMap();
const LETTER_OR_DIGIT = /[\p{L}\p{M}\p{N}]/u;
const LETTER_COST = 1000;
const CONTEXT_LENGTH = 32;
const MAX_REACH = 100;
const EDITABLE_CURSOR_PROPS = ["cursor-position", "selection-bound"];
const BUFFER_CURSOR_PROPS = ["cursor-position", "has-selection"];

const movedOffset = (offset: number, { start, end, length }: TextChange): number => {
    if (offset <= start) {
        return offset;
    }

    return offset >= end ? offset - end + start + length : Math.min(offset, start + length);
};

const weighChars = (text: string): WeighedChar[] =>
    Array.from(text, (char) => ({ char: char.toLowerCase(), cost: LETTER_OR_DIGIT.test(char) ? LETTER_COST : 1 }));

const letterIndices = (chars: readonly WeighedChar[]): number[] =>
    chars.flatMap(({ cost }, index) => (cost === LETTER_COST ? index : []));

const skipSharedLetters = (removed: readonly WeighedChar[], inserted: readonly WeighedChar[]): [number, number] => {
    const letters = letterIndices(removed);
    const written = letterIndices(inserted);

    const mismatch = letters.findIndex(
        (letter, index) => removed[letter]?.char !== inserted[written[index] ?? -1]?.char,
    );

    const last = (mismatch === -1 ? letters.length : mismatch) - 1;

    return [(letters[last] ?? -1) + 1, (written[last] ?? -1) + 1];
};

const prefixCosts = (
    removed: readonly WeighedChar[],
    inserted: readonly WeighedChar[],
    canSkipInserted: boolean,
): number[] => {
    let costs = [0];

    for (const { cost } of inserted) {
        costs.push(canSkipInserted ? 0 : (costs.at(-1) ?? 0) + cost);
    }

    for (const { char, cost } of removed) {
        const previous = costs;
        let diagonal = previous[0] ?? 0;
        let left = diagonal + cost;
        costs = [left];

        for (const [index, target] of inserted.entries()) {
            const up = previous[index + 1] ?? 0;
            const replaced = diagonal + (char === target.char ? 0 : Math.max(cost, target.cost));
            left = Math.min(replaced, up + cost, left + target.cost);
            diagonal = up;
            costs.push(left);
        }
    }

    return costs;
};

const cursorCosts = (
    before: readonly WeighedChar[],
    after: readonly WeighedChar[],
    inserted: readonly WeighedChar[],
): number[] => {
    const near = inserted.slice(0, before.length + 2 * MAX_REACH);
    const isCut = after.length > MAX_REACH || inserted.length > near.length;
    const costsAfter = prefixCosts(after.slice(0, MAX_REACH).reverse(), near.toReversed(), isCut).reverse();

    return prefixCosts(before, near, false).map((cost, index) => cost + (costsAfter[index] ?? 0));
};

const movedCursor = (offset: number, edit: TextEdit): number => {
    const kept = weighChars(edit.kept.slice(-CONTEXT_LENGTH));
    const start = edit.start - kept.length;
    const cursor = offset - start;
    const moved = movedOffset(offset, edit);

    if (cursor <= 0 || offset >= edit.end) {
        return moved;
    }

    const removed = [...kept, ...weighChars(edit.removed)];
    const inserted = [...kept, ...weighChars(edit.inserted)];
    const [from, at] = skipSharedLetters(removed.slice(0, Math.max(0, cursor - CONTEXT_LENGTH)), inserted);

    if (cursor - from > MAX_REACH) {
        return moved;
    }

    const costs = cursorCosts(removed.slice(from, cursor), removed.slice(cursor), inserted.slice(at));
    const least = Math.min(...costs);

    return offset > edit.start && costs[moved - start - at] === least ? moved : start + at + costs.indexOf(least);
};

const splitAtCursor = (edits: readonly ContentEdit[], cursor: number): ContentEdit[] =>
    edits.flatMap((edit) =>
        cursor > edit.start && cursor < edit.end
            ? splitEdit(edit, cursor - edit.start, movedCursor(cursor, edit) - edit.start)
            : edit,
    );

const losesCursor = (offset: number, edit: TextEdit): boolean =>
    movedCursor(movedCursor(offset, edit), {
        start: edit.start,
        end: edit.start + edit.length,
        length: edit.end - edit.start,
        kept: edit.kept,
        removed: edit.inserted,
        inserted: edit.removed,
    }) !== offset;

const followCursor = (
    object: GObject.Object,
    place: CursorPlace,
    after: string,
    diff: (before: string, after: string) => TextEdit[],
): number => {
    const lost = lostPlaces.get(object);
    const isLost = lost?.left.text === place.text && lost.left.offset === place.offset;
    const stood = isLost ? lost.stood : place;
    const changes = diff(stood.text, after);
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

const writeAroundCursor = (editable: Gtk.Editable, text: string, cursor: number, writer: EditableWriter): void => {
    for (const edit of splitAtCursor(diffText(editable.text, text), cursor).toReversed()) {
        writer.edit(edit);
    }

    if (editable.text !== text) {
        writer.replace();
    }
};

const keepingEditableSelection = (editable: Gtk.Editable, text: string, writer: EditableWriter): void => {
    const holder = cursorHolder(editable);
    const cursor = holder.cursorPosition;
    const bound = holder.selectionBound;
    const before = editable.text;

    movingCursor(editable, EDITABLE_CURSOR_PROPS, () => {
        writeAroundCursor(editable, text, cursor, writer);
        const after = editable.text;
        const edits = diffText(before, after);
        const isCollapsed = cursor === bound;

        const moved = isCollapsed
            ? followCursor(editable, { text: before, offset: cursor }, after, diffText)
            : edits.reduceRight(movedCursor, cursor);

        const movedBound = isCollapsed ? moved : edits.reduceRight(movedCursor, bound);

        if (holder.cursorPosition !== moved || holder.selectionBound !== movedBound) {
            holder.selectRegion(movedBound, moved);
        }
    });
};

const writeEditableText = (editable: Gtk.Editable, text: string): void => {
    keepingEditableSelection(editable, text, {
        edit: ({ start, end, inserted }) => {
            editable.deleteText(start, end);
            editable.insertText(inserted, -1, start);
        },
        replace: () => {
            editable.text = text;
        },
    });
};

const writeEntryBufferText = (buffer: Gtk.EntryBuffer, editable: Gtk.Editable, text: string): void => {
    keepingEditableSelection(editable, text, {
        edit: ({ start, end, length, inserted }) => {
            buffer.deleteText(start, end - start);
            buffer.insertText(start, inserted, length);
        },
        replace: () => {
            buffer.setText(text, -1);
        },
    });
};

const selectionBoundOffset = (buffer: Gtk.TextBuffer): number =>
    buffer.getIterAtMark(buffer.getSelectionBound()).getOffset();

const keepingBufferSelection = (
    buffer: Gtk.TextBuffer,
    edits: readonly ContentEdit[],
    isTyped: boolean,
    write: (edits: readonly ContentEdit[]) => void,
): void => {
    const cursor = buffer.cursorPosition;
    const bound = selectionBoundOffset(buffer);
    const isCollapsed = cursor === bound;
    const isEdited = isTyped && edits.some((edit) => losesCursor(cursor, edit));
    const before = isCollapsed && (isEdited || lostPlaces.has(buffer)) ? bufferSlice(buffer) : null;

    movingCursor(buffer, BUFFER_CURSOR_PROPS, () => {
        write(splitAtCursor(edits, cursor));

        const moved =
            before === null
                ? edits.reduceRight(movedCursor, cursor)
                : followCursor(buffer, { text: before, offset: cursor }, bufferSlice(buffer), diffLines);

        const movedBound = isCollapsed ? moved : edits.reduceRight(movedCursor, bound);

        if (buffer.cursorPosition !== moved || selectionBoundOffset(buffer) !== movedBound) {
            buffer.selectRange(buffer.getIterAtOffset(moved), buffer.getIterAtOffset(movedBound));
        }
    });
};

const movingBufferCursor = (buffer: Gtk.TextBuffer, move: () => void): void => {
    movingCursor(buffer, BUFFER_CURSOR_PROPS, move);
};

export { writeEditableText, writeEntryBufferText, keepingBufferSelection, movingBufferCursor };
