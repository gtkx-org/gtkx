import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { hasSignalListener } from "@gtkx/runtime/internal";
import { ancestors } from "../traversal.js";
import { callBooleanGetter, getCallableMethod, getWidgetTypeName } from "../widget-getters.js";
import { queryAllControllers, receivesEventsFor, runsFor } from "./controller.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import { selectContainerChild, unselectOtherChildren } from "./indexed-children.js";
import { labelClickGesture } from "./label-click.js";
import { isClickTransparent, type NativeClick, nativeClickFor } from "./native-click.js";
import {
    approachPress,
    createPointerSequence,
    crossingSteps,
    isPointerHandled,
    type NativeGesture,
    type NativeStop,
    pointerGesturesFor,
    type PointerOptions,
    type PointerSequence,
    pressPointer,
    pressTargetFor,
    releasePointer,
    restPointer,
} from "./pointer-sequence.js";
import type { UserEventState } from "./state.js";
import { textClickGesture, textViewClickGesture } from "./text-click.js";

type ClickScope = { target: Gtk.Widget; clicked: Gtk.Widget; isInternalAllowed: boolean };

/**
 * GTK's own handling of a primary click at a widget: GTK's own click gestures that receive the press for it, whether
 * the press stops there, and the outcome GTK gives the click.
 */
type ClickTarget = {
    widget: Gtk.Widget;
    gestures: NativeGesture[];
    isClaiming: boolean;
    native: NativeClick | null;
};

const PRIMARY_BUTTONS: Set<number> = new Set([0, Gdk.BUTTON_PRIMARY]);
const MENU_ITEM_TYPE_NAME = "GtkModelButton";

const isPrimaryGesture = (gesture: Gtk.GestureSingle): boolean => PRIMARY_BUTTONS.has(gesture.getButton());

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

type RowInListBox = { row: Gtk.ListBoxRow; listBox: Gtk.ListBox };

/** Activates a list box row as a click does: its action when it has one, or the list box's `row-activated`. */
const activateListBoxRow = ({ row, listBox }: RowInListBox): void => {
    if (!row.getActivatable()) {
        return;
    }

    const action = row.getActionName();

    if (action === null) {
        listBox.emit("row-activated", row);
    } else {
        row.activateAction(action, row.getActionTargetValue());
    }
};

/**
 * Replaces a list box's selection with the row as a click does in GTK, which reports the selection even when the row
 * was already selected.
 */
const updateListBoxSelection = ({ row, listBox }: RowInListBox): void => {
    const wasSelected = row.isSelected();
    replaceContainerSelection(listBox, row);

    if (wasSelected) {
        listBox.emit("row-selected", row);
        listBox.emit("selected-rows-changed");
    }
};

/**
 * GTK's own click gesture of a list box, whose handlers never claim the sequence, so the press and the release go on to
 * the list box's ancestors. The release on the pressed row selects and activates it after a single click when the list
 * box activates rows on a single click, and replaces the selection with it otherwise; a second press activates it when
 * the list box does not.
 */
const listBoxClickGesture = (pressed: RowInListBox, gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: (nPress) => {
        if (nPress === 2 && !pressed.listBox.getActivateOnSingleClick()) {
            activateListBoxRow(pressed);
        }
    },
    released: (nPress) => {
        if (nPress === 1 && pressed.listBox.getActivateOnSingleClick()) {
            pressed.listBox.selectRow(pressed.row);
            activateListBoxRow(pressed);
        } else {
            updateListBoxSelection(pressed);
        }
    },
});

/** A list box row and its list box, whose own click gesture handles a press on the row. */
const listBoxRowFor = (widget: Gtk.Widget): RowInListBox | null => {
    const parent = widget.getParent();

    return widget instanceof Gtk.ListBoxRow && parent instanceof Gtk.ListBox ? { row: widget, listBox: parent } : null;
};

type ChildInFlowBox = { child: Gtk.FlowBoxChild; flowBox: Gtk.FlowBox };

/**
 * Replaces a flow box's selection with the child as a click does in GTK, which reports the selection even when the
 * child was already selected.
 */
const updateFlowBoxSelection = ({ child, flowBox }: ChildInFlowBox): void => {
    const wasSelected = child.isSelected();
    replaceContainerSelection(flowBox, child);

    if (wasSelected) {
        flowBox.emit("selected-children-changed");
    }
};

/**
 * GTK's own click gesture of a flow box. The release on the pressed child claims the sequence, then selects and
 * activates the child when the flow box activates children on a single click, and replaces the selection with it
 * otherwise; a second press claims the sequence and activates the child when the flow box does not.
 */
const flowBoxClickGesture = (pressed: ChildInFlowBox, gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: (nPress) => {
        if (nPress === 2 && !pressed.flowBox.getActivateOnSingleClick()) {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
            pressed.flowBox.emit("child-activated", pressed.child);
        }
    },
    released: () => {
        gesture.setState(Gtk.EventSequenceState.CLAIMED);

        if (pressed.flowBox.getActivateOnSingleClick()) {
            pressed.flowBox.selectChild(pressed.child);
            pressed.flowBox.emit("child-activated", pressed.child);
        } else {
            updateFlowBoxSelection(pressed);
        }
    },
});

/** A flow box child and its flow box, whose own click gesture handles a press on the child. */
const flowBoxChildFor = (widget: Gtk.Widget): ChildInFlowBox | null => {
    const parent = widget.getParent();

    return widget instanceof Gtk.FlowBoxChild && parent instanceof Gtk.FlowBox
        ? { child: widget, flowBox: parent }
        : null;
};

/** How GTKX runs the handlers of GTK's own click gestures on a widget whose response to a click it knows. */
const knownGestureFor = (widget: Gtk.Widget): ((gesture: Gtk.GestureClick) => NativeGesture) | null => {
    if (widget instanceof Gtk.Button) {
        return buttonClickGesture;
    }

    if (widget instanceof Gtk.CheckButton) {
        return (gesture) => checkButtonClickGesture(widget, gesture);
    }

    if (widget instanceof Gtk.Text) {
        return (gesture) => textClickGesture(widget, gesture);
    }

    if (widget instanceof Gtk.TextView) {
        return (gesture) => textViewClickGesture(widget, gesture);
    }

    if (widget instanceof Gtk.Label) {
        return (gesture) => labelClickGesture(widget, gesture);
    }

    return null;
};

/** GTK's own click gestures on the widget that run for a primary press on `target`. */
const ownClickGestures = (widget: Gtk.Widget, target: Gtk.Widget): Gtk.GestureClick[] =>
    queryAllControllers(widget, Gtk.GestureClick).filter(
        (gesture) => isPrimaryGesture(gesture) && !hasSignalListener(gesture) && runsFor(gesture, widget, target),
    );

/** GTK's own click gestures of the list box or flow box the widget is a row or child of, which handle a press on it. */
const boxClickGesturesFor = (widget: Gtk.Widget, target: Gtk.Widget): NativeGesture[] | null => {
    const row = listBoxRowFor(widget);

    if (row !== null) {
        return ownClickGestures(row.listBox, target).map((gesture) => listBoxClickGesture(row, gesture));
    }

    const child = flowBoxChildFor(widget);

    return child === null
        ? null
        : ownClickGestures(child.flowBox, target).map((gesture) => flowBoxClickGesture(child, gesture));
};

const authoredTargetFor = (widget: Gtk.Widget, target: Gtk.Widget): ClickTarget | null =>
    pointerGesturesFor(widget, target).some(isPrimaryGesture)
        ? { widget, gestures: [], isClaiming: false, native: null }
        : null;

const gestureTargetFor = (widget: Gtk.Widget, scope: ClickScope): ClickTarget | null => {
    if (widget instanceof Gtk.WindowHandle) {
        return { widget, gestures: [], isClaiming: true, native: null };
    }

    const boxGestures = boxClickGesturesFor(widget, scope.target);

    if (boxGestures !== null) {
        return { widget, gestures: boxGestures, isClaiming: false, native: null };
    }

    const gestures = ownClickGestures(widget, scope.target);
    const known = knownGestureFor(widget);

    if (known !== null && gestures.length > 0) {
        return { widget, gestures: gestures.map(known), isClaiming: false, native: null };
    }

    const authored = authoredTargetFor(widget, scope.target);

    if (authored !== null) {
        return authored;
    }

    if (scope.isInternalAllowed && gestures.length > 0) {
        return {
            widget,
            gestures: gestures.map(pressClaimingGesture),
            isClaiming: false,
            native: null,
        };
    }

    return null;
};

/**
 * The click target a widget forms for a press on `scope.target`. Past the target's event limit, such as the popover
 * it sits in, only gestures an app added without a propagation limit receive the press: GTK's own click gestures keep
 * the default same-native limit.
 */
const clickTargetFor = (widget: Gtk.Widget, scope: ClickScope): ClickTarget | null => {
    if (isClickTransparent(widget)) {
        return null;
    }

    if (!receivesEventsFor(widget, Gtk.PropagationLimit.SAME_NATIVE, scope.target)) {
        return authoredTargetFor(widget, scope.target);
    }

    const native = nativeClickFor(widget, widget === scope.clicked);

    if (native !== null) {
        return { widget, gestures: [], isClaiming: true, native };
    }

    return gestureTargetFor(widget, scope);
};

const nextClickWidget = (current: Gtk.Widget, target: ClickTarget | null): Gtk.Widget | null =>
    target?.isClaiming === true ? null : current.getParent();

/**
 * GTK's own handling of a press on `target`, a widget inside the clicked one or that one itself, from the target up.
 * GTK's own click gestures of a widget whose handling GTKX does not know take the press only above the clicked widget,
 * when nothing below took it.
 */
const collectClickTargets = (target: Gtk.Widget, clicked: Gtk.Widget): ClickTarget[] => {
    const targets: ClickTarget[] = [];
    let current: Gtk.Widget | null = target;

    while (current !== null) {
        const scope = { target, clicked, isInternalAllowed: clicked.isAncestor(current) && targets.length === 0 };
        const clickTarget = clickTargetFor(current, scope);
        const next = nextClickWidget(current, clickTarget);

        if (clickTarget !== null) {
            targets.push(clickTarget);
        }

        current = next;
    }

    return targets;
};

/**
 * Whether a press at a point of the clicked widget reaches GTK handling that GTKX knows before it leaves the widget,
 * from the widget GTK picks there up to the clicked widget itself.
 */
const reachesClickTarget = (clicked: Gtk.Widget, at: PointerOptions): boolean => {
    const target = pressTargetFor(clicked, at);
    const chain = [target, ...ancestors(target)];

    return chain
        .slice(0, chain.indexOf(clicked) + 1)
        .some(
            (widget) =>
                isClickTransparent(widget) ||
                clickTargetFor(widget, { target, clicked, isInternalAllowed: false }) !== null,
        );
};

const applyClickOutcome = (target: ClickTarget, nPress: number, modifiers: Gdk.ModifierType): void => {
    target.native?.(target.widget, nPress, modifiers);
};

/** Whether GTK's own click gesture on the widget acts without the real pointer event, as on buttons and menu items. */
const isButtonLike = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Button ||
    widget instanceof Gtk.CheckButton ||
    getWidgetTypeName(widget) === MENU_ITEM_TYPE_NAME;

/**
 * Whether GTK's own handling is known to act on a click: GTKX applies the outcome a real click has or runs a model of
 * its gesture handlers, or it is a menu item. GTK's other gestures read the real pointer event, so a click that
 * reaches only them may do nothing.
 */
const isHandlingTarget = (target: ClickTarget): boolean =>
    target.native !== null ||
    isButtonLike(target.widget) ||
    (target.gestures.length > 0 &&
        (knownGestureFor(target.widget) !== null ||
            listBoxRowFor(target.widget) !== null ||
            flowBoxChildFor(target.widget) !== null));

const toNativeStop = (target: ClickTarget): NativeStop => ({
    widget: target.widget,
    gestures: target.gestures,
    claimsAt: target.isClaiming ? target.widget : null,
    isHandling: isHandlingTarget(target),
    applyOutcome: (nPress, modifiers) => {
        applyClickOutcome(target, nPress, modifiers);
    },
});

/**
 * A pointer pressing `button` on the widget. A primary press also reaches GTK's own click handling of the widget it
 * lands on and its ancestors where `@gtkx/testing` knows it, as for buttons, rows and tabs.
 */
const createClickSequence = (
    state: UserEventState,
    widget: Gtk.Widget,
    button: number,
    point: PointerOptions,
): PointerSequence =>
    createPointerSequence(state, widget, {
        button,
        modifiers: state.modifierState,
        point,
        stopsFor:
            button === Gdk.BUTTON_PRIMARY
                ? (target) => collectClickTargets(target, widget).map(toNativeStop)
                : undefined,
    });

/** Applies the outcome GTK's own widgets give the clicks the sequence completed, such as selecting a row. */
const finishClick = (sequence: PointerSequence): void => {
    for (const stop of sequence.released) {
        stop.applyOutcome(sequence.nPress, sequence.modifiers);
    }
};

const deliverClick = async (
    state: UserEventState,
    widget: Gtk.Widget,
    nPress: number,
    point: PointerOptions,
    activates: (widget: Gtk.Widget, at: PointerOptions) => boolean = () => false,
): Promise<boolean> => {
    const sequence = createClickSequence(state, widget, Gdk.BUTTON_PRIMARY, point);
    let isActivated = false;
    const presses = Array.from({ length: nPress }, () => [
        () => {
            isActivated ||= activates(widget, point);

            if (!isActivated) {
                pressPointer(sequence);
            }
        },
        () => {
            releasePointer(sequence);
        },
    ]);

    await wrapPointerEvent(
        widget,
        ...crossingSteps(() => {
            approachPress(sequence);
        }),
        ...presses.flat(),
        () => {
            finishClick(sequence);
        },
        () => {
            restPointer(sequence);
        },
    );

    return isActivated || isPointerHandled(sequence);
};

/**
 * Activates a widget, as keyboard activation does, when a press on it would reach no GTK handling that GTKX knows
 * before it leaves the widget, and returns whether it did.
 */
const isActivatedInsteadOfPressed = (widget: Gtk.Widget, at: PointerOptions): boolean =>
    widget.getAccessibleRole() !== Gtk.AccessibleRole.LABEL &&
    !reachesClickTarget(widget, at) &&
    Gtk.Widget.prototype.activate.call(widget);

/**
 * Presses and releases a widget, or activates it when the press would reach no GTK handling that GTKX knows, and
 * returns whether anything is known to have handled the click.
 */
const click = (state: UserEventState, widget: Gtk.Widget, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, widget, 1, options, isActivatedInsteadOfPressed);

/** Delivers a double-click gesture. */
const dblClick = (state: UserEventState, widget: Gtk.Widget, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, widget, 2, options);
/** Delivers a triple-click gesture. */
const tripleClick = (state: UserEventState, widget: Gtk.Widget, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, widget, 3, options);

export { createClickSequence, finishClick, click, dblClick, tripleClick };
