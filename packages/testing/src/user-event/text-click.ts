import * as Gtk from "@gtkx/gi/gtk";
import type { NativeGesture } from "./pointer-sequence.js";

/** The position in a `GtkText` whose cursor is nearest to `x`, in the widget's coordinates. */
const textPositionAt = (text: Gtk.Text, x: number): number => {
    const positions = Array.from({ length: [...text.getText()].length + 1 }, (_, position) => position);
    const distanceTo = (position: number): number => Math.abs(text.computeCursorExtents(position)[0].getX() - x);

    return positions.reduce((nearest, position) => (distanceTo(position) < distanceTo(nearest) ? position : nearest));
};

const isInRange = ([isRange, start, end]: [boolean, number, number], position: number): boolean =>
    isRange && Math.min(start, end) <= position && position <= Math.max(start, end);

/**
 * GTK's own click gesture of a `GtkText`, the text of an entry. A press focuses the text when it can, as GTK does
 * without selecting its contents, claims the sequence and places the cursor at the pressed point; a press inside the
 * selection keeps it until the release.
 */
const textClickGesture = (text: Gtk.Text, gesture: Gtk.GestureClick): NativeGesture => {
    let pressedInSelectionAt: number | null = null;

    return {
        gesture,
        pressed: (nPress, x) => {
            pressedInSelectionAt = null;

            if (!text.hasFocus()) {
                if (!text.getFocusOnClick()) {
                    return;
                }

                text.grabFocusWithoutSelecting();
            }

            gesture.setState(Gtk.EventSequenceState.CLAIMED);

            if (nPress !== 1) {
                return;
            }

            const position = textPositionAt(text, x);

            if (isInRange(text.getSelectionBounds(), position)) {
                pressedInSelectionAt = x;
            } else {
                text.selectRegion(position, position);
            }
        },
        released: () => {
            if (pressedInSelectionAt !== null) {
                const position = textPositionAt(text, pressedInSelectionAt);
                text.selectRegion(position, position);
            }
        },
    };
};

const textViewIterAt = (textView: Gtk.TextView, x: number, y: number): Gtk.TextIter => {
    const [bufferX, bufferY] = textView.windowToBufferCoords(Gtk.TextWindowType.WIDGET, Math.trunc(x), Math.trunc(y));

    return textView.getIterAtLocation(bufferX, bufferY)[1];
};

/**
 * GTK's own click gesture of a `GtkTextView`. A press focuses the text view and places the cursor at the pressed
 * point; a press inside the selection, which GTK hands to its drag gesture, claims the sequence and keeps the
 * selection until the release.
 */
const textViewClickGesture = (textView: Gtk.TextView, gesture: Gtk.GestureClick): NativeGesture => {
    let isPressedInSelection = false;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            isPressedInSelection = false;
            textView.grabFocus();

            if (nPress !== 1) {
                return;
            }

            const buffer = textView.getBuffer();
            const iter = textViewIterAt(textView, x, y);
            const [hasSelection, start, end] = buffer.getSelectionBounds();
            isPressedInSelection = hasSelection && iter.inRange(start, end);

            if (isPressedInSelection) {
                gesture.setState(Gtk.EventSequenceState.CLAIMED);
            } else {
                buffer.placeCursor(iter);
            }
        },
        released: (_nPress, x, y) => {
            if (isPressedInSelection) {
                textView.getBuffer().placeCursor(textViewIterAt(textView, x, y));
            }
        },
    };
};

export { textClickGesture, textViewClickGesture };
