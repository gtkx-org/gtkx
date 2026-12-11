import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { hasSignalListener } from "@gtkx/runtime/internal";
import { callBooleanGetter, getCallableMethod, getWidgetTypeName, hasWidgetMethod } from "../widget-getters.js";
import { queryAllControllers, receivesEventsFor, runsFor } from "./controller.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import { hasIndexedChildren, selectContainerChild, SELECTED_PROBE, unselectOtherChildren } from "./indexed-children.js";
import { isClickTransparent, type NativeClick, nativeClickFor } from "./native-click.js";
import {
    createPointerSequence,
    isPointerHandled,
    type NativeGesture,
    type NativeStop,
    pointerGesturesOf,
    type PointerSequence,
    pressPointer,
    releasePointer,
} from "./pointer-sequence.js";
import type { UserEventState } from "./state.js";

type ClickScope = { clicked: Gtk.Widget; isInternalAllowed: boolean };

/**
 * GTK's own handling of a primary click at a widget: its own click gestures that receive the press, whether the press
 * stops there, or at the container it selects a child of, and the outcome GTK gives the click.
 */
type ClickTarget = {
    widget: Gtk.Widget;
    container: Gtk.Widget | null;
    gestures: NativeGesture[];
    isClaiming: boolean;
    native: NativeClick | null;
};

const PRIMARY_BUTTONS: Set<number> = new Set([0, Gdk.BUTTON_PRIMARY]);
const MENU_ITEM_TYPE_NAME = "GtkModelButton";

const containerFor = (widget: Gtk.Widget): Gtk.Widget | null => {
    const parent = widget.getParent();

    return parent !== null && hasWidgetMethod(widget, SELECTED_PROBE) && hasIndexedChildren(parent) ? parent : null;
};

const isPrimaryGesture = (gesture: Gtk.GestureSingle): boolean => PRIMARY_BUTTONS.has(gesture.getButton());

/**
 * GTK's own click gesture of a button, whose handlers need no real event: the release handler claims the sequence,
 * then emits `clicked`.
 */
const buttonClickGesture = (gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: (nPress, x, y) => {
        gesture.emit("pressed", nPress, x, y);
    },
    released: (nPress, x, y) => {
        gesture.setState(Gtk.EventSequenceState.CLAIMED);
        gesture.emit("released", nPress, x, y);
    },
});

/**
 * GTK's own click gesture of a check button, whose handlers need no real event: the release handler claims the
 * sequence and toggles the button, unless it is the active button of a radio group.
 */
const checkButtonClickGesture = (checkButton: Gtk.CheckButton, gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: (nPress, x, y) => {
        gesture.emit("pressed", nPress, x, y);
    },
    released: (nPress, x, y) => {
        if (!checkButton.getActive() || checkButton.getAccessibleRole() !== Gtk.AccessibleRole.RADIO) {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
        }

        gesture.emit("released", nPress, x, y);
    },
});

/** GTK's own click gesture of another widget, whose handlers are run as they are, taken to claim the press. */
const pressClaimingGesture = (gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: (nPress, x, y) => {
        gesture.emit("pressed", nPress, x, y);
        gesture.setState(Gtk.EventSequenceState.CLAIMED);
    },
    released: (nPress, x, y) => {
        gesture.emit("released", nPress, x, y);
    },
});

/** How GTKX runs the handlers of GTK's own click gestures on a widget whose response to a click it knows. */
const knownGestureFor = (widget: Gtk.Widget): ((gesture: Gtk.GestureClick) => NativeGesture) | null => {
    if (widget instanceof Gtk.Button) {
        return buttonClickGesture;
    }

    if (widget instanceof Gtk.CheckButton) {
        return (gesture) => checkButtonClickGesture(widget, gesture);
    }

    return null;
};

/** GTK's own click gestures on the widget that run for a primary press on `clicked`. */
const ownClickGestures = (widget: Gtk.Widget, clicked: Gtk.Widget): Gtk.GestureClick[] =>
    queryAllControllers(widget, Gtk.GestureClick).filter(
        (gesture) => isPrimaryGesture(gesture) && !hasSignalListener(gesture) && runsFor(gesture, widget, clicked),
    );

const authoredTargetFor = (widget: Gtk.Widget, clicked: Gtk.Widget): ClickTarget | null =>
    pointerGesturesOf(widget, clicked).some(isPrimaryGesture)
        ? { widget, container: null, gestures: [], isClaiming: false, native: null }
        : null;

const gestureTargetFor = (widget: Gtk.Widget, clicked: Gtk.Widget, isInternalAllowed: boolean): ClickTarget | null => {
    if (widget instanceof Gtk.WindowHandle) {
        return { widget, container: null, gestures: [], isClaiming: true, native: null };
    }

    const container = containerFor(widget);

    if (container !== null) {
        return { widget, container, gestures: [], isClaiming: true, native: null };
    }

    const gestures = ownClickGestures(widget, clicked);
    const known = knownGestureFor(widget);

    if (known !== null && gestures.length > 0) {
        return { widget, container: null, gestures: gestures.map(known), isClaiming: false, native: null };
    }

    const authored = authoredTargetFor(widget, clicked);

    if (authored !== null) {
        return authored;
    }

    if (isInternalAllowed && gestures.length > 0) {
        return {
            widget,
            container: null,
            gestures: gestures.map(pressClaimingGesture),
            isClaiming: false,
            native: null,
        };
    }

    return null;
};

/**
 * The click target a widget forms for a press on `scope.clicked`. Past the clicked widget's event limit, such as the
 * popover it sits in, only gestures an app added without a propagation limit receive the press: GTK's own click
 * gestures keep the default same-native limit.
 */
const clickTargetFor = (widget: Gtk.Widget, scope: ClickScope): ClickTarget | null => {
    const { clicked } = scope;

    if (isClickTransparent(widget)) {
        return null;
    }

    if (!receivesEventsFor(widget, Gtk.PropagationLimit.SAME_NATIVE, clicked)) {
        return authoredTargetFor(widget, clicked);
    }

    const native = nativeClickFor(widget, widget === clicked);

    if (native !== null) {
        return { widget, container: null, gestures: [], isClaiming: true, native };
    }

    return gestureTargetFor(widget, clicked, scope.isInternalAllowed);
};

const isSelfClickTarget = (widget: Gtk.Widget): boolean =>
    isClickTransparent(widget) || clickTargetFor(widget, { clicked: widget, isInternalAllowed: false }) !== null;

const nextClickWidget = (current: Gtk.Widget, target: ClickTarget | null): Gtk.Widget | null =>
    target?.isClaiming === true ? null : current.getParent();

const collectClickTargets = (widget: Gtk.Widget): ClickTarget[] => {
    const targets: ClickTarget[] = [];
    let current: Gtk.Widget | null = widget;

    while (current !== null) {
        const scope = { clicked: widget, isInternalAllowed: current !== widget && targets.length === 0 };
        const target = clickTargetFor(current, scope);
        const next = nextClickWidget(current, target);

        if (target !== null) {
            targets.push(target);
        }

        current = next;
    }

    return targets;
};

const isSingleClickActivating = (container: Gtk.Widget): boolean =>
    callBooleanGetter(container, "getActivateOnSingleClick") ?? true;

const isMultipleSelection = (container: Gtk.Widget): boolean =>
    getCallableMethod<[], Gtk.SelectionMode>(container, "getSelectionMode")?.() === Gtk.SelectionMode.MULTIPLE;

const isChildSelectable = (child: Gtk.Widget): boolean => callBooleanGetter(child, "getSelectable") ?? true;

const replaceContainerSelection = (container: Gtk.Widget, child: Gtk.Widget): void => {
    if (!isChildSelectable(child)) {
        return;
    }

    selectContainerChild(container, child);

    if (isMultipleSelection(container)) {
        unselectOtherChildren(container, child);
    }
};

const isActivatedByClick = (container: Gtk.Widget, nPress: number): boolean =>
    isSingleClickActivating(container) || nPress > 1;

const isSelectionReplacedByClick = (container: Gtk.Widget, nPress: number): boolean =>
    nPress > 1 || !isSingleClickActivating(container);

const applyContainerOutcome = (target: ClickTarget, nPress: number): void => {
    const { container, widget } = target;

    if (container === null || widget.getParent() !== container) {
        return;
    }

    if (isActivatedByClick(container, nPress)) {
        Gtk.Widget.prototype.activate.call(widget);
    }

    if (isSelectionReplacedByClick(container, nPress)) {
        replaceContainerSelection(container, widget);
    }
};

const applyClickOutcome = (target: ClickTarget, nPress: number, modifiers: Gdk.ModifierType): void => {
    if (target.native === null) {
        applyContainerOutcome(target, nPress);

        return;
    }

    target.native(target.widget, nPress, modifiers);
};

/** Whether GTK's own click gesture on the widget acts without the real pointer event, as on buttons and menu items. */
const isButtonLike = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Button ||
    widget instanceof Gtk.CheckButton ||
    getWidgetTypeName(widget) === MENU_ITEM_TYPE_NAME;

/**
 * Whether GTK's own handling is known to act on a click: GTKX applies the outcome a real click has, or it is a button,
 * check button or menu item. GTK's other gestures read the real pointer event, so a click that reaches only them may
 * do nothing.
 */
const isHandlingTarget = (target: ClickTarget): boolean =>
    target.native !== null || target.container !== null || isButtonLike(target.widget);

const toNativeStop = (target: ClickTarget): NativeStop => ({
    widget: target.widget,
    gestures: target.gestures,
    claimsAt: target.isClaiming ? (target.container ?? target.widget) : null,
    isHandling: isHandlingTarget(target),
    applyOutcome: (nPress, modifiers) => {
        applyClickOutcome(target, nPress, modifiers);
    },
});

const clickStopsFor = (widget: Gtk.Widget): NativeStop[] => collectClickTargets(widget).map(toNativeStop);

/**
 * A pointer pressing `button` on the widget. A primary press also reaches GTK's own click handling of the widget and
 * its ancestors where `@gtkx/testing` knows it, as for buttons, rows and tabs.
 */
const createClickSequence = (state: UserEventState, widget: Gtk.Widget, button: number): PointerSequence =>
    createPointerSequence(widget, {
        button,
        modifiers: state.modifierState,
        stopsFor: button === Gdk.BUTTON_PRIMARY ? clickStopsFor : undefined,
    });

/** Applies the outcome GTK's own widgets give the clicks the sequence completed, such as selecting a row. */
const finishClick = (sequence: PointerSequence): void => {
    for (const stop of sequence.released) {
        stop.applyOutcome(sequence.nPress, sequence.modifiers);
    }
};

const deliverClick = async (state: UserEventState, widget: Gtk.Widget, nPress: number): Promise<boolean> => {
    const sequence = createClickSequence(state, widget, Gdk.BUTTON_PRIMARY);
    const presses = Array.from({ length: nPress }, () => [
        () => {
            pressPointer(sequence);
        },
        () => {
            releasePointer(sequence);
        },
    ]);

    await wrapPointerEvent(widget, ...presses.flat(), () => {
        finishClick(sequence);
    });

    return isPointerHandled(sequence);
};

const tryActivate = async (widget: Gtk.Widget): Promise<boolean> => {
    if (widget.getAccessibleRole() === Gtk.AccessibleRole.LABEL) {
        return false;
    }

    let isActivated = false;

    await wrapPointerEvent(widget, () => {
        isActivated = Gtk.Widget.prototype.activate.call(widget);
    });

    return isActivated;
};

/** Activates or presses and releases a widget, and returns whether anything is known to have handled the click. */
const click = async (state: UserEventState, widget: Gtk.Widget): Promise<boolean> => {
    if (!isSelfClickTarget(widget) && (await tryActivate(widget))) {
        return true;
    }

    return deliverClick(state, widget, 1);
};

/** Delivers a double-click gesture. */
const dblClick = (state: UserEventState, widget: Gtk.Widget): Promise<boolean> => deliverClick(state, widget, 2);
/** Delivers a triple-click gesture. */
const tripleClick = (state: UserEventState, widget: Gtk.Widget): Promise<boolean> => deliverClick(state, widget, 3);

export { createClickSequence, finishClick, click, dblClick, tripleClick };
