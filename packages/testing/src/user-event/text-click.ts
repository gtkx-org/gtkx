import * as Gtk from "@gtkx/gi/gtk";
import type * as Pango from "@gtkx/gi/pango";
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
 * Selects the word around the cursor of a `GtkText`, from the word boundary before the cursor to the one after it, as
 * GTK does, or the whole text when the text is hidden.
 */
const selectTextWord = (text: Gtk.Text): void => {
    const position = text.getPosition();
    const attrs = text.createPangoLayout(text.getText()).getLogAttrsReadonly();
    const length = attrs.length - 1;
    const isBoundary = ({ isWordStart, isWordEnd }: Pango.LogAttr, index: number): boolean =>
        text.getVisibility() && index > 0 && index < length && (isWordStart !== 0 || isWordEnd !== 0);
    const start = attrs.findLastIndex((attr, index) => index < position && isBoundary(attr, index));
    const end = attrs.findIndex((attr, index) => index > position && isBoundary(attr, index));
    text.selectRegion(Math.max(start, 0), end === -1 ? length : end);
};

/**
 * GTK's own click gesture of a `GtkText`, the text of an entry. A press focuses the text when it can, as GTK does
 * without selecting its contents, claims the sequence and places the cursor at the pressed point; a press inside the
 * selection keeps it until the release. A second press selects the word around the cursor, and a third the whole text.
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

            if (nPress === 2) {
                selectTextWord(text);
            } else if (nPress === 3) {
                text.selectRegion(0, -1);
            }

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

/** The display line around an iter, as `GtkTextView` extends a selection to lines. */
const lineAround = (textView: Gtk.TextView, location: Gtk.TextIter): [Gtk.TextIter, Gtk.TextIter] => {
    const start = location.copy();
    const end = location.copy();
    textView.backwardDisplayLineStart(start);

    if (!textView.startsDisplayLine(location)) {
        textView.forwardDisplayLineEnd(end);
    }

    return [start, end];
};

/**
 * The word around an iter, as `GtkTextView` extends a selection to words: the word the iter is inside, or else the
 * space between the words before and after it on its line.
 */
const wordAround = (location: Gtk.TextIter): [Gtk.TextIter, Gtk.TextIter] => {
    const start = location.copy();
    const end = location.copy();

    if (location.insideWord()) {
        if (!start.startsWord()) {
            start.backwardVisibleWordStart();
        }

        if (!end.endsWord() && !end.forwardVisibleWordEnd()) {
            end.forwardToEnd();
        }

        return [start, end];
    }

    if (start.backwardVisibleWordStart()) {
        start.forwardVisibleWordEnd();
    }

    if (start.getLine() !== location.getLine()) {
        start.assign(location);
        start.setLineOffset(0);
    }

    if (!end.forwardVisibleWordEnd()) {
        end.forwardToEnd();
    }

    if (end.endsWord()) {
        end.backwardVisibleWordStart();
    }

    return [start, end.getLine() === location.getLine() ? end : location.copy()];
};

/**
 * GTK's own click gesture of a `GtkTextView`. A press focuses the text view and places the cursor at the pressed
 * point; a press inside the selection, which GTK hands to its drag gesture, claims the sequence and keeps the
 * selection until the release. A second press selects the word at the pressed point, and a third its display line, as
 * the text view's default `extend-selection` handler finds them.
 */
const textViewClickGesture = (textView: Gtk.TextView, gesture: Gtk.GestureClick): NativeGesture => {
    let isPressedInSelection = false;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            isPressedInSelection = false;
            textView.grabFocus();

            if (nPress === 2 || nPress === 3) {
                const location = textViewIterAt(textView, x, y);
                const [start, end] = nPress === 2 ? wordAround(location) : lineAround(textView, location);
                textView.getBuffer().selectRange(start, end);
            }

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
