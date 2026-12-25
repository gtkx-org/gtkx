import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { hasSignalListener } from "@gtkx/runtime/internal";
import { queryAllControllers } from "./controller.js";
import type { NativeGesture, Point } from "./pointer-sequence.js";

const UTF8 = new TextEncoder();
const UTF8_DECODER = new TextDecoder();

/** The character offset in a label's text at a point in its coordinates, as GTK finds where a press lands. */
const labelOffsetAt = (label: Gtk.Label, x: number, y: number): number => {
    const [layoutX, layoutY] = label.getLayoutOffsets();
    const [, index, trailing] = label
        .getLayout()
        .xyToIndex((Math.trunc(x) - layoutX) * Pango.SCALE, (Math.trunc(y) - layoutY) * Pango.SCALE);

    return [...UTF8_DECODER.decode(UTF8.encode(label.getText()).slice(0, index))].length + trailing;
};

/** Moves GTK's own motion controller of the label to a point, which makes the link there the label's active one. */
const hoverLabel = (label: Gtk.Label, x: number, y: number): void => {
    for (const controller of queryAllControllers(label, Gtk.EventControllerMotion)) {
        if (!hasSignalListener(controller)) {
            controller.emit("motion", x, y);
        }
    }
};

/** Places the cursor of a selectable label at a point, which drops its selection. */
const placeLabelCursor = (label: Gtk.Label, x: number, y: number): void => {
    const offset = labelOffsetAt(label, x, y);
    label.selectRegion(offset, offset);
};

/**
 * Focuses a selectable label and places its cursor at a point, as a press does, unless the point is inside its
 * selection, and returns whether it is.
 */
const pressSelectableLabel = (label: Gtk.Label, x: number, y: number): boolean => {
    const [hasSelection, start, end] = label.getSelectionBounds();
    const offset = labelOffsetAt(label, x, y);
    const isInSelection = hasSelection && Math.min(start, end) <= offset && offset <= Math.max(start, end);

    if (!label.hasFocus()) {
        label.grabFocus();
    }

    if (isInSelection) {
        label.selectRegion(start, end);
    } else {
        placeLabelCursor(label, x, y);
    }

    return isInSelection;
};

/** Whether a pointer that moved between the points drags what it pressed, by GTK's drag threshold. */
const isDragged = (label: Gtk.Label, from: Point, to: Point): boolean =>
    label.dragCheckThreshold(Math.trunc(from.x), Math.trunc(from.y), Math.trunc(to.x), Math.trunc(to.y));

/** Whether a pointer pressed at the cursor of a selectable label and now at the point has selected text on the way. */
const hasDraggedOverText = (label: Gtk.Label, x: number, y: number): boolean =>
    label.getSelectable() && labelOffsetAt(label, x, y) !== label.getSelectionBounds()[1];

/** Selects the word at a point of a selectable label, from the word start before it to the word end after it. */
const selectLabelWord = (label: Gtk.Label, x: number, y: number): void => {
    const offset = labelOffsetAt(label, x, y);
    const attrs = label.getLayout().getLogAttrsReadonly();
    const start = attrs.findLastIndex((attr, index) => index > 0 && index < offset && attr.isWordStart !== 0);
    const end = attrs.findIndex((attr, index) => index > offset && attr.isWordEnd !== 0);
    label.selectRegion(Math.max(start, 0), end);
};

/**
 * GTK's own click gesture of a label with links or selectable text. A press claims the sequence, and one elsewhere
 * than on a link of a label that cannot be selected denies it; a single click on a link activates the link at the
 * release, unless the pointer has left it or was dragged over selectable text, or the label had selected text. A press
 * on a selectable label focuses it and places the cursor at the pressed point, or keeps the selection it lands in until
 * a release near it, as moving away drags the selected text. A second press selects the word there and a third the
 * whole text.
 */
const labelClickGesture = (label: Gtk.Label, gesture: Gtk.GestureClick): NativeGesture => {
    let pressedLink: string | null = null;
    let selectionPress: Point | null = null;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            hoverLabel(label, x, y);
            gesture.setState(Gtk.EventSequenceState.CLAIMED);

            if (!label.getSelectable()) {
                pressedLink = label.getCurrentUri();

                if (pressedLink === null) {
                    gesture.setState(Gtk.EventSequenceState.DENIED);
                }
            } else if (nPress === 1) {
                const [hadSelection] = label.getSelectionBounds();
                selectionPress = pressSelectableLabel(label, x, y) ? { x, y } : null;
                pressedLink = hadSelection ? null : label.getCurrentUri();
            } else if (nPress === 2) {
                selectLabelWord(label, x, y);
            } else if (nPress === 3) {
                label.selectRegion(0, -1);
            }
        },
        released: (nPress, x, y) => {
            if (nPress !== 1) {
                return;
            }

            if (selectionPress !== null) {
                if (!isDragged(label, selectionPress, { x, y })) {
                    placeLabelCursor(label, x, y);
                }
            } else if (
                pressedLink !== null &&
                label.getCurrentUri() === pressedLink &&
                !hasDraggedOverText(label, x, y)
            ) {
                label.emit("activate-link", pressedLink);
            }
        },
    };
};

export { labelClickGesture };
