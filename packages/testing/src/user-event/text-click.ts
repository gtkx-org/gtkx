import type * as Pango from "@gtkx/gi/pango";
import * as Gtk from "@gtkx/gi/gtk";
import type { NativeGesture } from "./pointer-sequence.js";

const textPositionAt = (text: Gtk.Text, x: number): number => {
    const positions = Array.from({ length: [...text.getText()].length + 1 }, (_, position) => position);
    const distanceTo = (position: number): number => Math.abs(text.computeCursorExtents(position)[0].getX() - x);

    return positions.reduce((nearest, position) => (distanceTo(position) < distanceTo(nearest) ? position : nearest));
};

const isInRange = ([isRange, start, end]: [boolean, number, number], position: number): boolean =>
    isRange && Math.min(start, end) <= position && position <= Math.max(start, end);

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

const didAcceptPress = (text: Gtk.Text): boolean => {
    if (!text.hasFocus()) {
        if (!text.getFocusOnClick()) {
            return false;
        }

        text.grabFocusWithoutSelecting();
    }

    return true;
};

const didPressSelection = (text: Gtk.Text, x: number): boolean => {
    const position = textPositionAt(text, x);
    const isInSelection = isInRange(text.getSelectionBounds(), position);

    if (!isInSelection) {
        text.selectRegion(position, position);
    }

    return isInSelection;
};

const textClickGesture = (text: Gtk.Text, gesture: Gtk.GestureClick): NativeGesture => {
    let pressedInSelectionAt: number | null = null;

    return {
        gesture,
        pressed: (nPress, x) => {
            pressedInSelectionAt = null;

            if (!didAcceptPress(text)) {
                return;
            }

            gesture.setState(Gtk.EventSequenceState.CLAIMED);

            if (nPress === 1) {
                pressedInSelectionAt = didPressSelection(text, x) ? x : null;
            } else if (nPress === 2) {
                selectTextWord(text);
            } else if (nPress === 3) {
                text.selectRegion(0, -1);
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

const extendedSelection = (
    textView: Gtk.TextView,
    nPress: number,
    location: Gtk.TextIter,
): [Gtk.TextIter, Gtk.TextIter] => {
    const granularity = nPress === 2 ? Gtk.TextExtendSelection.WORD : Gtk.TextExtendSelection.LINE;
    const start = location.copy();
    const end = location.copy();

    return textView.emit("extend-selection", granularity, location, start, end) ? [start, end] : [location, location];
};

const textViewClickGesture = (textView: Gtk.TextView, gesture: Gtk.GestureClick): NativeGesture => {
    let isPressedInSelection = false;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            isPressedInSelection = false;
            textView.grabFocus();

            if (nPress === 2 || nPress === 3) {
                const [start, end] = extendedSelection(textView, nPress, textViewIterAt(textView, x, y));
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
