import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { hasSignalListener } from "@gtkx/runtime/internal";
import type { Step } from "../act.js";
import { ancestors } from "../traversal.js";
import { callBooleanGetter, getCallableMethod, getWidgetTypeName } from "../widget-getters.js";
import { queryAllControllers, receivesEventsFor, runsFor } from "./controller.js";
import { clickButton } from "./display-pointer.js";
import { canUseDisplayPointer, useDisplayPointer } from "./display-press.js";
import { editableLabelClickGesture, isEditableLabelText } from "./editable-label-click.js";
import { joinSteps, wrapPointerSteps } from "./event-wrapper.js";
import { selectContainerChild, unselectOtherChildren } from "./indexed-children.js";
import { labelClickGesture } from "./label-click.js";
import { listRowClickGesture } from "./list-row-click.js";
import { isClickTransparent, isColumnHeader, isFactoryRow, type NativeClick, nativeClickFor } from "./native-click.js";
import {
    approachPress,
    createPointerSequence,
    crossingSteps,
    isPointerHandled,
    listensFor,
    mappedPath,
    type NativeGesture,
    type NativeStop,
    pointerGesturesFor,
    type PointerOptions,
    type PointerSequence,
    type PointerSequenceOptions,
    pressPointer,
    pressTargetFor,
    releasePointer,
    restPointer,
} from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";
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

const MENU_ITEM_TYPE_NAME = "GtkModelButton";
const MENU_BAR_ITEM_TYPE_NAME = "GtkPopoverMenuBarItem";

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

/** Focuses a list box row as a click does in GTK, unless a widget inside it has the focus or a click never focuses it. */
const focusListBoxRow = (row: Gtk.ListBoxRow): void => {
    const focused = row.getRoot()?.getFocus();

    if (row.getFocusOnClick() && focused?.isAncestor(row) !== true) {
        row.grabFocus();
    }
};

/**
 * Focuses the row and replaces the list box's selection with it as a click does in GTK, which reports the selection
 * even when the row was already selected.
 */
const updateListBoxSelection = ({ row, listBox }: RowInListBox): void => {
    const wasSelected = row.isSelected();
    focusListBoxRow(row);
    replaceContainerSelection(listBox, row);

    if (wasSelected) {
        listBox.emit("row-selected", row);
        listBox.emit("selected-rows-changed");
    }
};

/**
 * GTK's own click gesture of a list box, whose handlers never claim the sequence, so the press and the release go on to
 * the list box's ancestors. A release on the pressed row selects, focuses and activates it after a single click when the
 * list box activates rows on a single click, and otherwise focuses it and replaces the selection with it, for which
 * GTK's handler reads the modifiers of a real event; a second press activates it when the list box does not. A press
 * that moves or holds too long to be a click does neither.
 */
const listBoxClickGesture = (pressed: RowInListBox, gesture: Gtk.GestureClick): NativeGesture => {
    let isActive = true;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            gesture.emit("pressed", nPress, x, y);
        },
        stopped: () => {
            isActive = false;
        },
        released: (nPress, x, y) => {
            if (nPress === 1 && pressed.listBox.getActivateOnSingleClick()) {
                gesture.emit("released", nPress, x, y);
            } else if (isActive && pressed.listBox.getRowAtY(Math.trunc(y)) === pressed.row) {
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
 * Focuses the child and replaces the flow box's selection with it as a click does in GTK, which reports the selection
 * even when the child was already selected.
 */
const updateFlowBoxSelection = ({ child, flowBox }: ChildInFlowBox): void => {
    const wasSelected = child.isSelected();
    child.grabFocus();
    replaceContainerSelection(flowBox, child);

    if (wasSelected) {
        flowBox.emit("selected-children-changed");
    }
};

/**
 * GTK's own click gesture of a flow box. A release on the pressed child claims the sequence, then selects, focuses and
 * activates the child when the flow box activates children on a single click, and otherwise focuses it and replaces the
 * selection with it, for which GTK's handler reads the modifiers of a real event; a second press claims the sequence
 * and activates the child when the flow box does not. A press that moves or holds too long to be a click does neither.
 */
const flowBoxClickGesture = (pressed: ChildInFlowBox, gesture: Gtk.GestureClick): NativeGesture => {
    let isActive = true;

    return {
        gesture,
        pressed: (nPress, x, y) => {
            if (nPress === 2 && !pressed.flowBox.getActivateOnSingleClick()) {
                gesture.setState(Gtk.EventSequenceState.CLAIMED);
            }

            gesture.emit("pressed", nPress, x, y);
        },
        stopped: () => {
            isActive = false;
        },
        released: (nPress, x, y) => {
            if (!isActive || pressed.flowBox.getChildAtPos(Math.trunc(x), Math.trunc(y)) !== pressed.child) {
                return;
            }

            gesture.setState(Gtk.EventSequenceState.CLAIMED);

            if (pressed.flowBox.getActivateOnSingleClick()) {
                gesture.emit("released", nPress, x, y);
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

    if (isFactoryRow(widget)) {
        return (gesture) => listRowClickGesture(widget, gesture);
    }

    return textGestureFor(widget) ?? itemGestureFor(widget);
};

/** GTK's own click gestures on the widget that run for a press of the button, the primary one by default, on `target`. */
const ownClickGestures = (
    widget: Gtk.Widget,
    target: Gtk.Widget,
    button: number = Gdk.BUTTON_PRIMARY,
): Gtk.GestureClick[] =>
    queryAllControllers(widget, Gtk.GestureClick).filter(
        (gesture) => listensFor(gesture, button) && !hasSignalListener(gesture) && runsFor(gesture, widget, target),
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
    pointerGesturesFor(widget, target).some((gesture) => listensFor(gesture, Gdk.BUTTON_PRIMARY))
        ? gestureTarget(widget, [], false)
        : null;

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

/**
 * Whether the widget's own click gesture leaves a press on `target` alone: a window and its title bar take presses to
 * resize, move and close the window, a notebook takes them on its tabs, and a navigation view on a mouse's back button.
 */
const isPressedThrough = (widget: Gtk.Widget, target: Gtk.Widget): boolean =>
    widget instanceof Gtk.Window ||
    widget instanceof Gtk.WindowHandle ||
    widget instanceof Adw.NavigationView ||
    (widget instanceof Gtk.Notebook &&
        ancestors(target).some((ancestor) => ancestor.getParent() === widget && ancestor instanceof Gtk.Stack));

/**
 * Whether a press of the button on `target` reaches a click gesture of a widget library that GTKX does not model, such
 * as a terminal's or a tab bar's, before one it does. Its handlers read the event, so only a real one runs them.
 */
const reachesLibraryGesture = (target: Gtk.Widget, clicked: Gtk.Widget, button: number): boolean => {
    const isPrimary = button === Gdk.BUTTON_PRIMARY;

    for (const owner of mappedPath(target)) {
        if (isPressedThrough(owner, target) || (isPrimary && isClickTransparent(owner))) {
            continue;
        }

        if (
            isPrimary &&
            (nativeClickFor(owner, owner === clicked) !== null || knownGesturesFor(owner, target).length > 0)
        ) {
            return false;
        }

        if (ownClickGestures(owner, target, button).length > 0) {
            return true;
        }
    }

    return false;
};

const toNativeStop = (target: ClickTarget): NativeStop => ({
    widget: target.widget,
    gestures: target.gestures,
    claimsAt: target.isClaiming ? target.widget : null,
    isHandling: target.isHandling,
    applyOutcome: () => {
        target.native?.(target.widget);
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

/**
 * The steps that press and release a pointer's button on its widget, as often as given. A press that reaches a widget
 * library's own click gesture is made with the headless display's pointer, whose events that gesture can read. The
 * click gestures there are then reset, so that they stop counting presses before GTK's double-click time runs out.
 */
const clickSteps = function* (sequence: PointerSequence, nPress: number): Generator<Step> {
    const { state, widget, button, point } = sequence;

    yield* crossingSteps(() => {
        approachPress(sequence);
    });

    const target = pressTargetFor(widget, point);

    if (reachesLibraryGesture(target, widget, button) && canUseDisplayPointer(state, widget, point)) {
        const gestures = mappedPath(target).flatMap((owner) => queryAllControllers(owner, Gtk.GestureClick));
        sequence.isOnDisplay = true;
        yield () =>
            useDisplayPointer(state, widget, point, (pointer, display) =>
                clickButton(pointer, display, button, nPress),
            );
        yield () => {
            for (const gesture of gestures) {
                gesture.reset();
            }
        };

        return;
    }

    for (let press = 0; press < nPress; press++) {
        yield joinSteps(
            () => {
                pressPointer(sequence);
            },
            () => {
                releasePointer(sequence);
            },
        );
    }

    yield () => {
        restPointer(sequence);
    };
};

const deliverClick = async (
    state: UserEventState,
    target: Gtk.Accessible,
    nPress: number,
    options: PointerOptions,
): Promise<boolean> => {
    const { widget, at } = await locateTarget(target, options);
    const sequence = createClickSequence(state, widget, Gdk.BUTTON_PRIMARY, at);
    await wrapPointerSteps(widget, clickSteps(sequence, nPress));

    return isPointerHandled(sequence);
};

/** Presses and releases a widget, and returns whether anything is known to have handled the click. */
const click = (state: UserEventState, target: Gtk.Accessible, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, target, 1, options);

/** Delivers a double-click gesture. */
const dblClick = (state: UserEventState, target: Gtk.Accessible, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, target, 2, options);
/** Delivers a triple-click gesture. */
const tripleClick = (state: UserEventState, target: Gtk.Accessible, options: PointerOptions = {}): Promise<boolean> =>
    deliverClick(state, target, 3, options);

export { clickSteps, createClickSequence, createHeldSequence, click, dblClick, tripleClick };
