import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { hasSignalListener } from "@gtkx/runtime/internal";
import { ancestors } from "../traversal.js";
import { callBooleanGetter, getCallableMethod, getWidgetTypeName } from "../widget-getters.js";
import { queryAllControllers, receivesEventsFor, runsFor } from "./controller.js";
import { editableLabelClickGesture, isEditableLabelText } from "./editable-label-click.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import { selectContainerChild, unselectOtherChildren } from "./indexed-children.js";
import { labelClickGesture } from "./label-click.js";
import { isClickTransparent, isColumnHeader, type NativeClick, nativeClickFor } from "./native-click.js";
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
    type PointerSequenceOptions,
    pressPointer,
    releasePointer,
    restPointer,
} from "./pointer-sequence.js";
import type { UserEventState } from "./state.js";
import { textClickGesture, textViewClickGesture } from "./text-click.js";

type ClickScope = { target: Gtk.Widget; clicked: Gtk.Widget; isInternalAllowed: boolean };

/**
 * GTK's own handling of a primary click at a widget: GTK's own click gestures that receive the press for it, whether
 * the press stops there, whether GTKX knows the handling to act on a click, and the outcome GTK gives the click.
 */
type ClickTarget = {
    widget: Gtk.Widget;
    gestures: NativeGesture[];
    isClaiming: boolean;
    isHandling: boolean;
    native: NativeClick | null;
};

/** How GTKX runs the handlers of one of GTK's own click gestures. */
type GestureModel = (gesture: Gtk.GestureClick) => NativeGesture;

const PRIMARY_BUTTONS: Set<number> = new Set([0, Gdk.BUTTON_PRIMARY]);
const MENU_ITEM_TYPE_NAME = "GtkModelButton";
const MENU_BAR_ITEM_TYPE_NAME = "GtkPopoverMenuBarItem";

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

/**
 * GTK's own click gesture of an expander's title, whose handlers need no real event and never claim the sequence: the
 * release toggles the expander.
 */
const passiveClickGesture = (gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: (nPress, x, y) => {
        gesture.emit("pressed", nPress, x, y);
    },
    released: (nPress, x, y) => {
        gesture.emit("released", nPress, x, y);
    },
});

/**
 * GTK's own click gesture of an item of a popover menu. A press focuses the item and claims the sequence, and the
 * release chooses it. When that closes the popover under the pointer, the pointer leaves the item, whose own handler
 * then drops the timer a motion over the item started to focus it.
 */
const menuItemClickGesture = (item: Gtk.Widget, gesture: Gtk.GestureClick): NativeGesture => ({
    ...pressClaimingGesture(gesture),
    released: (nPress, x, y) => {
        gesture.emit("released", nPress, x, y);

        for (const controller of item.getMapped() ? [] : queryAllControllers(item, Gtk.EventControllerMotion)) {
            controller.notify("contains-pointer");
        }
    },
});

/** GTK's own click gesture of a switch: a release on the switch claims the sequence and toggles it. */
const switchClickGesture = (toggle: Gtk.Switch, gesture: Gtk.GestureClick): NativeGesture => ({
    ...passiveClickGesture(gesture),
    released: (_nPress, x, y) => {
        if (toggle.contains(x, y)) {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
            toggle.setActive(!toggle.getActive());
        }
    },
});

/**
 * GTK's own click gesture of a spin button's "+" or "−", which runs beside the gesture of the button itself. A press
 * focuses the spin button and, when its text can be edited, steps the value and claims the sequence.
 */
const spinButtonClickGesture = (
    spinButton: Gtk.SpinButton,
    stepButton: Gtk.Button,
    gesture: Gtk.GestureClick,
): NativeGesture => ({
    ...passiveClickGesture(gesture),
    pressed: (nPress, x, y) => {
        gesture.emit("pressed", nPress, x, y);

        if (spinButton.getEditable()) {
            spinButton.spin(stepButton.hasCssClass("up") ? Gtk.SpinType.STEP_FORWARD : Gtk.SpinType.STEP_BACKWARD, 0);
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
        }
    },
});

/** GTK's own click gestures of a button: its own, and the one a spin button adds to its "+" and "−" for any button. */
const buttonGestureFor = (button: Gtk.Button): GestureModel => {
    const parent = button.getParent();

    return (gesture) =>
        parent instanceof Gtk.SpinButton && gesture.getButton() === 0
            ? spinButtonClickGesture(parent, button, gesture)
            : buttonClickGesture(gesture);
};

/**
 * GTK's own click gesture of a column header, for a press that goes on as a drag or a hold: it claims the press, which
 * moves or resizes the column instead of sorting by it.
 */
const headerPressGesture = (gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: () => {
        gesture.setState(Gtk.EventSequenceState.CLAIMED);
    },
    released: () => undefined,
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
 * the list box's ancestors. A release on the pressed row selects and activates it after a single click when the list
 * box activates rows on a single click, and replaces the selection with it otherwise; a second press activates it when
 * the list box does not. A press that moves or holds too long to be a click does neither.
 */
const listBoxClickGesture = (pressed: RowInListBox, gesture: Gtk.GestureClick): NativeGesture => {
    let rowAtPress: Gtk.ListBoxRow | null = null;
    let isActive = true;

    return {
        gesture,
        pressed: (nPress, _x, y) => {
            rowAtPress = pressed.listBox.getRowAtY(Math.trunc(y));

            if (nPress === 2 && !pressed.listBox.getActivateOnSingleClick()) {
                activateListBoxRow(pressed);
            }
        },
        stopped: () => {
            isActive = false;
        },
        released: (nPress, _x, y) => {
            if (!isActive || pressed.listBox.getRowAtY(Math.trunc(y)) !== rowAtPress) {
                return;
            }

            if (nPress === 1 && pressed.listBox.getActivateOnSingleClick()) {
                pressed.listBox.selectRow(pressed.row);
                activateListBoxRow(pressed);
            } else {
                updateListBoxSelection(pressed);
            }
        },
    };
};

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
 * GTK's own click gesture of a flow box. A release on the pressed child claims the sequence, then selects and
 * activates the child when the flow box activates children on a single click, and replaces the selection with it
 * otherwise; a second press claims the sequence and activates the child when the flow box does not. A press that moves
 * or holds too long to be a click does neither.
 */
const flowBoxClickGesture = (pressed: ChildInFlowBox, gesture: Gtk.GestureClick): NativeGesture => {
    let childAtPress: Gtk.FlowBoxChild | null = null;
    let isActive = true;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            childAtPress = pressed.flowBox.getChildAtPos(Math.trunc(x), Math.trunc(y));

            if (nPress === 2 && !pressed.flowBox.getActivateOnSingleClick()) {
                gesture.setState(Gtk.EventSequenceState.CLAIMED);
                pressed.flowBox.emit("child-activated", pressed.child);
            }
        },
        stopped: () => {
            isActive = false;
        },
        released: (_nPress, x, y) => {
            if (!isActive || pressed.flowBox.getChildAtPos(Math.trunc(x), Math.trunc(y)) !== childAtPress) {
                return;
            }

            gesture.setState(Gtk.EventSequenceState.CLAIMED);

            if (pressed.flowBox.getActivateOnSingleClick()) {
                pressed.flowBox.selectChild(pressed.child);
                pressed.flowBox.emit("child-activated", pressed.child);
            } else {
                updateFlowBoxSelection(pressed);
            }
        },
    };
};

/** A flow box child and its flow box, whose own click gesture handles a press on the child. */
const flowBoxChildFor = (widget: Gtk.Widget): ChildInFlowBox | null => {
    const parent = widget.getParent();

    return widget instanceof Gtk.FlowBoxChild && parent instanceof Gtk.FlowBox
        ? { child: widget, flowBox: parent }
        : null;
};

/** Whether the widget is the title of an expander, the first child of the box inside it. */
const isExpanderTitle = (widget: Gtk.Widget): boolean => {
    const box = widget.getParent();

    return box?.getParent() instanceof Gtk.Expander && box.getFirstChild() === widget;
};

/** How GTKX runs the handlers of GTK's own click gestures on a text widget. */
const textGestureFor = (widget: Gtk.Widget): GestureModel | null => {
    if (widget instanceof Gtk.Text) {
        return (gesture) => textClickGesture(widget, gesture);
    }

    if (widget instanceof Gtk.TextView) {
        return (gesture) => textViewClickGesture(widget, gesture);
    }

    if (widget instanceof Gtk.Label) {
        return (gesture) =>
            isEditableLabelText(widget)
                ? editableLabelClickGesture(widget, gesture)
                : labelClickGesture(widget, gesture);
    }

    return null;
};

/** How GTKX runs the handlers of GTK's own click gestures on a menu item, a menu bar's item or an expander's title. */
const itemGestureFor = (widget: Gtk.Widget): GestureModel | null => {
    const typeName = getWidgetTypeName(widget);

    if (typeName === MENU_ITEM_TYPE_NAME) {
        return (gesture) => menuItemClickGesture(widget, gesture);
    }

    if (typeName === MENU_BAR_ITEM_TYPE_NAME) {
        return pressClaimingGesture;
    }

    return isExpanderTitle(widget) ? passiveClickGesture : null;
};

/** How GTKX runs the handlers of GTK's own click gestures on a widget whose response to a click it knows. */
const knownGestureFor = (widget: Gtk.Widget): GestureModel | null => {
    if (widget instanceof Gtk.Button) {
        return buttonGestureFor(widget);
    }

    if (widget instanceof Gtk.CheckButton) {
        return (gesture) => checkButtonClickGesture(widget, gesture);
    }

    if (widget instanceof Gtk.Switch) {
        return (gesture) => switchClickGesture(widget, gesture);
    }

    return textGestureFor(widget) ?? itemGestureFor(widget);
};

/** GTK's own click gestures on the widget that run for a primary press on `target`. */
const ownClickGestures = (widget: Gtk.Widget, target: Gtk.Widget): Gtk.GestureClick[] =>
    queryAllControllers(widget, Gtk.GestureClick).filter(
        (gesture) => isPrimaryGesture(gesture) && !hasSignalListener(gesture) && runsFor(gesture, widget, target),
    );

/** GTK's own click gestures of the list box or flow box the widget is a row or child of, which handle a press on it. */
const boxClickGesturesFor = (widget: Gtk.Widget, target: Gtk.Widget): NativeGesture[] => {
    const row = listBoxRowFor(widget);

    if (row !== null) {
        return ownClickGestures(row.listBox, target).map((gesture) => listBoxClickGesture(row, gesture));
    }

    const child = flowBoxChildFor(widget);

    return child === null
        ? []
        : ownClickGestures(child.flowBox, target).map((gesture) => flowBoxClickGesture(child, gesture));
};

/** GTK's own click gestures that handle a primary press at the widget in a way GTKX knows. */
const knownGesturesFor = (widget: Gtk.Widget, target: Gtk.Widget): NativeGesture[] => {
    const model = knownGestureFor(widget);

    return [
        ...boxClickGesturesFor(widget, target),
        ...(model === null ? [] : ownClickGestures(widget, target).map(model)),
    ];
};

const gestureTarget = (widget: Gtk.Widget, gestures: NativeGesture[], isHandling: boolean): ClickTarget => ({
    widget,
    gestures,
    isClaiming: false,
    isHandling,
    native: null,
});

const authoredTargetFor = (widget: Gtk.Widget, target: Gtk.Widget): ClickTarget | null =>
    pointerGesturesFor(widget, target).some(isPrimaryGesture) ? gestureTarget(widget, [], false) : null;

const gestureTargetFor = (widget: Gtk.Widget, scope: ClickScope): ClickTarget | null => {
    if (widget instanceof Gtk.WindowHandle) {
        return { widget, gestures: [], isClaiming: true, isHandling: false, native: null };
    }

    const known = knownGesturesFor(widget, scope.target);

    if (known.length > 0) {
        return gestureTarget(widget, known, true);
    }

    const authored = authoredTargetFor(widget, scope.target);

    if (authored !== null || !scope.isInternalAllowed) {
        return authored;
    }

    const internal = ownClickGestures(widget, scope.target).map(pressClaimingGesture);

    return internal.length > 0 ? gestureTarget(widget, internal, false) : null;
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
        return { widget, gestures: [], isClaiming: true, isHandling: true, native };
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
 * GTK's own click gestures that handle a press on `target` that goes on as a drag or a hold, from the target up. A
 * list item, a tab or a title bar has none: GTK leaves such a press to its ancestors.
 */
const collectHeldTargets = (target: Gtk.Widget): ClickTarget[] =>
    [target, ...ancestors(target)]
        .filter((widget) => receivesEventsFor(widget, Gtk.PropagationLimit.SAME_NATIVE, target))
        .map((widget) =>
            gestureTarget(
                widget,
                isColumnHeader(widget)
                    ? ownClickGestures(widget, target).map(headerPressGesture)
                    : knownGesturesFor(widget, target),
                true,
            ),
        );

const applyClickOutcome = (target: ClickTarget, nPress: number, modifiers: Gdk.ModifierType): void => {
    target.native?.(target.widget, nPress, modifiers);
};

const toNativeStop = (target: ClickTarget): NativeStop => ({
    widget: target.widget,
    gestures: target.gestures,
    claimsAt: target.isClaiming ? target.widget : null,
    isHandling: target.isHandling,
    applyOutcome: (nPress, modifiers) => {
        applyClickOutcome(target, nPress, modifiers);
    },
});

/**
 * A pointer pressing `button` on the widget to click it. A primary press also reaches GTK's own click handling of the
 * widget it lands on and its ancestors where `@gtkx/testing` knows it, as for buttons, rows and tabs.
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

/**
 * A pointer pressing the widget to drag it, hold it or draw on it. A primary press also reaches GTK's own click
 * gestures of the widget it lands on and its ancestors where `@gtkx/testing` knows them, as those of a button or an
 * entry, which claim the press from the gestures of the app as they do for a user.
 */
const createHeldSequence = (
    state: UserEventState,
    widget: Gtk.Widget,
    options: Omit<PointerSequenceOptions, "modifiers" | "stopsFor">,
): PointerSequence =>
    createPointerSequence(state, widget, {
        ...options,
        modifiers: state.modifierState,
        stopsFor:
            (options.button ?? Gdk.BUTTON_PRIMARY) === Gdk.BUTTON_PRIMARY
                ? (target) => collectHeldTargets(target).map(toNativeStop)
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
): Promise<boolean> => {
    const sequence = createClickSequence(state, widget, Gdk.BUTTON_PRIMARY, point);
    const presses = Array.from({ length: nPress }, () => [
        () => {
            pressPointer(sequence);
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

    return isPointerHandled(sequence);
};

/** Presses and releases a widget, and returns whether anything is known to have handled the click. */
const click = (state: UserEventState, widget: Gtk.Widget, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, widget, 1, options);

/** Delivers a double-click gesture. */
const dblClick = (state: UserEventState, widget: Gtk.Widget, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, widget, 2, options);
/** Delivers a triple-click gesture. */
const tripleClick = (state: UserEventState, widget: Gtk.Widget, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, widget, 3, options);

export { createClickSequence, createHeldSequence, finishClick, click, dblClick, tripleClick };
