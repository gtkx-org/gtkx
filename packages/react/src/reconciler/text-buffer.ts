import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { isValidElement } from "react";
import { future } from "virtual:gtkx-config";
import type { ElementNode } from "./node.js";
import type { Props } from "./registry.js";
import { applyWrite, connectHandler, connectInternalHandler } from "./signals.js";
import { placeAnchor, readContent } from "./text-content.js";
import { keepingBufferSelection, movingBufferCursor } from "./text-cursor.js";
import { type ContentEdit, diffContent, type InlineObject, OBJECT_CHAR, plainContent } from "./text-diff.js";

const heldTexts: WeakMap<Gtk.TextBuffer, string | null> = new WeakMap();
const editedBuffers: WeakSet<Gtk.TextBuffer> = new WeakSet();
const openActions: Set<Gtk.TextBuffer> = new Set();
const undoneBuffers: Set<Gtk.TextBuffer> = new Set();
const TEXT_PROP = "text";

const bufferText = (buffer: Gtk.TextBuffer, shouldIncludeHidden: boolean): string =>
    buffer.getText(buffer.getStartIter(), buffer.getEndIter(), shouldIncludeHidden);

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

const holdText = (buffer: Gtk.TextBuffer, text: string): string => {
    if (!heldTexts.has(buffer)) {
        buffer.connect("changed", () => {
            heldTexts.set(buffer, null);
        });
    }

    heldTexts.set(buffer, text);

    return text;
};

const heldText = (buffer: Gtk.TextBuffer, rendered: unknown): string => {
    const held = heldTexts.get(buffer) ?? bufferText(buffer, false);

    return holdText(buffer, held !== rendered && bufferText(buffer, true) === rendered ? rendered : held);
};

const endUserAction = (buffer: Gtk.TextBuffer): void => {
    if (openActions.delete(buffer)) {
        applyWrite(TEXT_PROP, () => {
            buffer.endUserAction();
        });
    }
};

const keepUserAction = (buffer: Gtk.TextBuffer): void => {
    if (buffer.getEnableUndo()) {
        openActions.add(buffer);

        applyWrite(TEXT_PROP, () => {
            buffer.beginUserAction();
        });
    }
};

const rendersText = (props: Props): boolean => {
    const children: unknown = Array.isArray(props.children) ? props.children.at(-1) : props.children;

    return props[TEXT_PROP] !== undefined || (isValidElement<Props>(children) && children.props.children !== undefined);
};

const watchHistory = (node: ElementNode): void => {
    const buffer = node.object;

    if (!(buffer instanceof Gtk.TextBuffer)) {
        return;
    }

    connectHandler(node, "history:end-user-action", "end-user-action", () => {
        if (rendersText(node.props)) {
            editedBuffers.add(buffer);
            keepUserAction(buffer);
        }
    });

    connectInternalHandler(node, "history:enable-undo", "notify::enable-undo", () => {
        endUserAction(buffer);
    });

    for (const signal of ["undo", "redo"]) {
        connectInternalHandler(node, `history:${signal}`, signal, () => {
            if (node.props[TEXT_PROP] === undefined || !future.v3ControlledRestore) {
                undoneBuffers.add(buffer);
            }
        });
    }
};

const hasUnsettledHistory = (): boolean => openActions.size > 0 || undoneBuffers.size > 0;

const settleHistory = (): void => {
    for (const buffer of openActions) {
        endUserAction(buffer);
    }

    undoneBuffers.clear();
};

const insertObject = (buffer: Gtk.TextBuffer, iter: Gtk.TextIter, object: InlineObject): void => {
    if (object instanceof Gtk.TextChildAnchor) {
        placeAnchor(buffer, iter, object);
    } else {
        buffer.insertPaintable(iter, object);
    }
};

const insertText = (buffer: Gtk.TextBuffer, iter: Gtk.TextIter, text: string): void => {
    if (text !== "") {
        buffer.insert(iter, text, -1);
    }
};

const applyEdit = (buffer: Gtk.TextBuffer, { start, end, content, from, to }: ContentEdit): void => {
    const iter = buffer.getIterAtOffset(end);
    let pieceStart = from;

    for (const [index, object] of content.objects) {
        if (index >= from && index < to) {
            insertText(buffer, iter, content.text.slice(pieceStart, index));
            insertObject(buffer, iter, object);
            pieceStart = index + 1;
        }
    }

    insertText(buffer, iter, content.text.slice(pieceStart, to));

    if (end > start) {
        buffer.delete(buffer.getIterAtOffset(start), buffer.getIterAtOffset(end));
    }
};

const editsObject = ({ removed, inserted }: ContentEdit): boolean =>
    removed.includes(OBJECT_CHAR) || inserted.includes(OBJECT_CHAR);

const leavesUndoneText = (buffer: Gtk.TextBuffer, edits: readonly ContentEdit[]): boolean =>
    undoneBuffers.has(buffer) && edits.length > 0 && !edits.some(editsObject);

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

const writeEdits = (buffer: Gtk.TextBuffer, edits: readonly ContentEdit[]): void => {
    keepingBufferSelection(buffer, edits, editedBuffers.delete(buffer), (placed) => {
        applyEdits(buffer, placed);
    });
};

const writeContent = (buffer: Gtk.TextBuffer, edits: readonly ContentEdit[]): void => {
    if (buffer.getCharCount() > 0) {
        writeEdits(buffer, edits);

        return;
    }

    movingBufferCursor(buffer, () => {
        applyEdits(buffer, edits);
    });
};

const replaceBufferText = (buffer: Gtk.TextBuffer, text: string): void => {
    const edits = diffContent(readContent(buffer, 0, buffer.getCharCount()), plainContent(text));

    if (!leavesUndoneText(buffer, edits)) {
        writeEdits(buffer, edits);
        holdText(buffer, text);
    }
};

export {
    TEXT_PROP,
    hasSameText,
    heldText,
    watchHistory,
    hasUnsettledHistory,
    settleHistory,
    leavesUndoneText,
    writeContent,
    replaceBufferText,
};
