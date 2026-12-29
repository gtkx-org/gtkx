import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { hasSignalListener } from "@gtkx/runtime/internal";
import type { NativeGesture, Point } from "./pointer-sequence.js";
import { queryAllControllers } from "./controller.js";

const UTF8 = new TextEncoder();
const UTF8_DECODER = new TextDecoder();

const labelOffsetAt = (label: Gtk.Label, x: number, y: number): number => {
    const [layoutX, layoutY] = label.getLayoutOffsets();

    const [, index, trailing] = label
        .getLayout()
        .xyToIndex((Math.trunc(x) - layoutX) * Pango.SCALE, (Math.trunc(y) - layoutY) * Pango.SCALE);

    return [...UTF8_DECODER.decode(UTF8.encode(label.getText()).slice(0, index))].length + trailing;
};

const hoverLabel = (label: Gtk.Label, x: number, y: number): void => {
    for (const controller of queryAllControllers(label, Gtk.EventControllerMotion)) {
        if (!hasSignalListener(controller)) {
            controller.emit("motion", x, y);
        }
    }
};

const placeLabelCursor = (label: Gtk.Label, x: number, y: number): void => {
    const offset = labelOffsetAt(label, x, y);
    label.selectRegion(offset, offset);
};

const pressSelectableLabel = (label: Gtk.Label, x: number, y: number): Point | null => {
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

    return isInSelection ? { x, y } : null;
};

const pressPlainLabel = (label: Gtk.Label, gesture: Gtk.GestureClick): string | null => {
    const link = label.getCurrentUri();

    if (link === null) {
        gesture.setState(Gtk.EventSequenceState.DENIED);
    }

    return link;
};

const isDragged = (label: Gtk.Label, from: Point, to: Point): boolean =>
    label.dragCheckThreshold(Math.trunc(from.x), Math.trunc(from.y), Math.trunc(to.x), Math.trunc(to.y));

const hasDraggedOverText = (label: Gtk.Label, x: number, y: number): boolean =>
    label.getSelectable() && labelOffsetAt(label, x, y) !== label.getSelectionBounds()[1];

const selectLabelWord = (label: Gtk.Label, x: number, y: number): void => {
    const offset = labelOffsetAt(label, x, y);
    const attrs = label.getLayout().getLogAttrsReadonly();
    const start = attrs.findLastIndex((attr, index) => index > 0 && index < offset && attr.isWordStart !== 0);
    const end = attrs.findIndex((attr, index) => index > offset && attr.isWordEnd !== 0);
    label.selectRegion(Math.max(start, 0), end);
};

const labelClickGesture = (label: Gtk.Label, gesture: Gtk.GestureClick): NativeGesture => {
    let pressedLink: string | null = null;
    let selectionPress: Point | null = null;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            hoverLabel(label, x, y);
            gesture.setState(Gtk.EventSequenceState.CLAIMED);

            if (!label.getSelectable()) {
                pressedLink = pressPlainLabel(label, gesture);
            } else if (nPress === 1) {
                const [hadSelection] = label.getSelectionBounds();
                selectionPress = pressSelectableLabel(label, x, y);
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
