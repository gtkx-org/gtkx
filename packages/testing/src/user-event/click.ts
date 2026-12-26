import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { hasSignalListener } from "@gtkx/runtime/internal";
import type { Step } from "../act.js";
import { scheduleNextFrame } from "../frame-sync.js";
import { ancestors } from "../traversal.js";
import { getWidgetTypeName } from "../widget-getters.js";
import { type ChildInFlowBox, type RowInListBox, selectFlowBoxChild, selectListBoxRow } from "./box-selection.js";
import { queryAllControllers, receivesEventsFor, runsFor } from "./controller.js";
import { clickButton } from "./display-pointer.js";
import { canUseDisplayPointer, createPressReset, useDisplayPointer } from "./display-press.js";
import { editableLabelClickGesture, isEditableLabelText } from "./editable-label-click.js";
import { joinSteps, wrapPointerSteps } from "./event-wrapper.js";
import { labelClickGesture } from "./label-click.js";
import { listRowClickGesture } from "./list-row-click.js";
import { isMenuItem } from "./menu-item.js";
import {
    isClickTransparent,
    isColumnHeader,
    isFactoryRow,
    isTab,
    type NativeClick,
    nativeClickFor,
} from "./native-click.js";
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

const MENU_BAR_ITEM_TYPE_NAME = "GtkPopoverMenuBarItem";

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
 * GTK's own click gesture whose press handler reads a real event: that of a range, which claims the press to move the
 * slider, or the one that opens a link button's context menu, which denies a primary press. Without a real event, a
 * press focuses the widget and sets that state, and the slider stays where it is.
 */
const focusingClickGesture = (
    widget: Gtk.Widget,
    gesture: Gtk.GestureClick,
    state: Gtk.EventSequenceState,
): NativeGesture => ({
    gesture,
    pressed: () => {
        if (!widget.hasFocus()) {
            widget.grabFocus();
        }

        gesture.setState(state);
    },
    released: () => undefined,
});

/**
 * GTK's own click gesture of an expander's title or a menu bar's item, whose handlers need no real event and never claim
 * the sequence: the release toggles the expander, and the press opens the item's menu.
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
 * release chooses it, also when the press closed a submenu and never reached the item. When that closes the popover
 * under the pointer, the pointer leaves the item, whose own handler then drops the timer a motion over the item started
 * to focus it.
 */
const menuItemClickGesture = (item: Gtk.Widget, gesture: Gtk.GestureClick): NativeGesture => ({
    ...pressClaimingGesture(gesture),
    released: (nPress, x, y) => {
        gesture.emit("released", nPress, x, y);

        for (const controller of item.getMapped() ? [] : queryAllControllers(item, Gtk.EventControllerMotion)) {
            controller.notify("contains-pointer");
        }
    },
    unpairedReleased: (x, y) => {
        gesture.emit("unpaired-release", x, y, Gdk.BUTTON_PRIMARY, null);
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

/** How far a press of each button on a spin button's "+" and "−" moves the value. */
type SpinTypes = { step: Gtk.SpinType; page: Gtk.SpinType; limit: Gtk.SpinType };

const SPIN_UP: SpinTypes = {
    step: Gtk.SpinType.STEP_FORWARD,
    page: Gtk.SpinType.PAGE_FORWARD,
    limit: Gtk.SpinType.END,
};
const SPIN_DOWN: SpinTypes = {
    step: Gtk.SpinType.STEP_BACKWARD,
    page: Gtk.SpinType.PAGE_BACKWARD,
    limit: Gtk.SpinType.HOME,
};

/**
 * GTK's own click gesture of a spin button's "+" or "−", which runs beside the gesture of the button itself. A press
 * focuses the spin button and, when its text can be edited, claims the sequence and moves the value: by a step for the
 * primary button and by a page for the middle one, once more when GTK's timer fires for a held press. The release of
 * the secondary button moves the value to its limit.
 */
const spinButtonClickGesture = (
    spinButton: Gtk.SpinButton,
    stepButton: Gtk.Button,
    gesture: Gtk.GestureClick,
): NativeGesture => {
    const { step, page, limit } = stepButton.hasCssClass("up") ? SPIN_UP : SPIN_DOWN;

    const spin = (): void => {
        const button = gesture.getCurrentButton();

        if (button === Gdk.BUTTON_PRIMARY) {
            spinButton.spin(step, 0);
        } else if (button === Gdk.BUTTON_MIDDLE) {
            spinButton.spin(page, 0);
        }
    };

    return {
        gesture,
        pressed: (nPress, x, y) => {
            gesture.emit("pressed", nPress, x, y);

            if (spinButton.getEditable()) {
                spin();
                gesture.setState(Gtk.EventSequenceState.CLAIMED);
            }
        },
        held: () => {
            if (spinButton.getEditable()) {
                spin();
            }
        },
        released: (nPress, x, y) => {
            gesture.emit("released", nPress, x, y);

            if (gesture.getCurrentButton() === Gdk.BUTTON_SECONDARY) {
                spinButton.spin(limit, 0);
            }
        },
    };
};

/** Whether the widget is the "+" or "−" of a spin button. */
const isSpinStep = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Button && widget.getParent() instanceof Gtk.SpinButton;

/**
 * GTK's own click gestures of a button: its own, and the one for any button that a spin button adds to its "+" and "−",
 * and a link button to itself.
 */
const buttonGestureFor = (button: Gtk.Button): GestureModel => {
    const parent = button.getParent();

    return (gesture) => {
        if (parent instanceof Gtk.SpinButton && gesture.getButton() === 0) {
            return spinButtonClickGesture(parent, button, gesture);
        }

        return button instanceof Gtk.LinkButton && gesture.getButton() === 0
            ? focusingClickGesture(button, gesture, Gtk.EventSequenceState.DENIED)
            : buttonClickGesture(gesture);
    };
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

/**
 * GTK's own click gesture of a list box, whose handlers never claim the sequence, so the press and the release go on to
 * the list box's ancestors. A release on the pressed row selects, focuses and activates it after a single click when the
 * list box activates rows on a single click, and otherwise focuses and selects it as the held modifiers ask, for which
 * GTK's handler reads a real event; a second press activates it when the list box does not. A press that moves or holds
 * too long to be a click does neither.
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
                selectListBoxRow(pressed, gesture.getCurrentEventState());
            }
        },
    };
};

/** A list box row and its list box, whose own click gesture handles a press on the row. */
const listBoxRowFor = (widget: Gtk.Widget): RowInListBox | null => {
    const parent = widget.getParent();

    return widget instanceof Gtk.ListBoxRow && parent instanceof Gtk.ListBox ? { row: widget, listBox: parent } : null;
};

/**
 * GTK's own click gesture of a flow box. A release on the pressed child claims the sequence, then selects, focuses and
 * activates the child when the flow box activates children on a single click, and otherwise focuses and selects it as
 * the held modifiers ask, for which GTK's handler reads a real event; a second press claims the sequence and activates
 * the child when the flow box does not. A press that moves or holds too long to be a click does neither.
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
                selectFlowBoxChild(pressed, gesture.getCurrentEventState());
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
    if (isMenuItem(widget)) {
        return (gesture) => menuItemClickGesture(widget, gesture);
    }

    return getWidgetTypeName(widget) === MENU_BAR_ITEM_TYPE_NAME || isExpanderTitle(widget)
        ? passiveClickGesture
        : null;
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

/**
 * How GTKX runs the handlers of GTK's own click gestures on a widget whose response to a click it does not know, or null
 * for a notebook, whose handler reads a real event and leaves a primary press beside the tabs alone.
 */
const internalGestureFor = (widget: Gtk.Widget): GestureModel | null => {
    if (widget instanceof Gtk.Notebook) {
        return null;
    }

    return widget instanceof Gtk.Range
        ? (gesture) => focusingClickGesture(widget, gesture, Gtk.EventSequenceState.CLAIMED)
        : pressClaimingGesture;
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

/**
 * GTK's own click gestures that handle a press of the button at the widget in a way GTKX knows: that of the primary
 * button at many widgets, and that of any other one at a spin button's "+" and "−".
 */
const knownGesturesFor = (widget: Gtk.Widget, target: Gtk.Widget, button: number): NativeGesture[] => {
    if (button !== Gdk.BUTTON_PRIMARY && !isSpinStep(widget)) {
        return [];
    }

    const model = knownGestureFor(widget);

    return [
        ...boxClickGesturesFor(widget, target),
        ...(model === null ? [] : ownClickGestures(widget, target, button).map(model)),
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

    const known = knownGesturesFor(widget, scope.target, Gdk.BUTTON_PRIMARY);

    if (known.length > 0) {
        return gestureTarget(widget, known, true);
    }

    const authored = authoredTargetFor(widget, scope.target);
    const model = scope.isInternalAllowed ? internalGestureFor(widget) : null;

    if (authored !== null || model === null) {
        return authored;
    }

    const internal = ownClickGestures(widget, scope.target).map(model);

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
        return { widget, gestures: [], isClaiming: !isTab(widget), isHandling: true, native };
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
 * GTK's own click gestures that handle a press of the button on `target` that goes on as a drag or a hold, or that is
 * not a primary one, from the target up. A list item, a tab or a title bar has none: GTK leaves such a press to its
 * ancestors.
 */
const collectHeldTargets = (target: Gtk.Widget, button: number): ClickTarget[] =>
    [target, ...ancestors(target)]
        .filter((widget) => receivesEventsFor(widget, Gtk.PropagationLimit.SAME_NATIVE, target))
        .map((widget) =>
            gestureTarget(
                widget,
                isColumnHeader(widget) && button === Gdk.BUTTON_PRIMARY
                    ? ownClickGestures(widget, target).map(headerPressGesture)
                    : knownGesturesFor(widget, target, button),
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
            (isPrimary && nativeClickFor(owner, owner === clicked) !== null) ||
            knownGesturesFor(owner, target, button).length > 0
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
 * A pointer pressing `button` on the widget to click it. The press also reaches GTK's own click handling of the widget
 * it lands on and its ancestors where `@gtkx/testing` knows it, as for buttons, rows and tabs with the primary button.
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
        stopsFor: (target) =>
            (button === Gdk.BUTTON_PRIMARY
                ? collectClickTargets(target, widget)
                : collectHeldTargets(target, button)
            ).map(toNativeStop),
    });

/**
 * A pointer pressing the widget to drag it, hold it or draw on it. The press also reaches GTK's own click gestures of
 * the widget it lands on and its ancestors where `@gtkx/testing` knows them, as those of a button or an entry with the
 * primary button, which claim the press from the gestures of the app as they do for a user.
 */
const createHeldSequence = (
    state: UserEventState,
    widget: Gtk.Widget,
    options: Omit<PointerSequenceOptions, "modifiers" | "stopsFor">,
): PointerSequence =>
    createPointerSequence(state, widget, {
        ...options,
        modifiers: state.modifierState,
        stopsFor: (target) => collectHeldTargets(target, options.button ?? Gdk.BUTTON_PRIMARY).map(toNativeStop),
    });

/**
 * The steps that press and release a pointer's button on its widget, as often as given. A press that reaches a widget
 * library's own click gesture is made with the headless display's pointer, whose events that gesture can read. The
 * click gestures there are then reset, so that they stop counting presses before GTK's double-click time runs out. When
 * a press closes a popover, GTK moves the focus out of the popover with its next frame, which a user's release follows.
 */
const clickSteps = function* (sequence: PointerSequence, nPress: number): Generator<Step> {
    const { state, widget, button, point } = sequence;

    yield* crossingSteps(() => {
        approachPress(sequence);
    });

    const target = pressTargetFor(widget, point);

    if (reachesLibraryGesture(target, widget, button) && canUseDisplayPointer(state, widget, point)) {
        const resetPresses = createPressReset(widget, point);
        sequence.isOnDisplay = true;
        yield () =>
            useDisplayPointer(state, widget, point, (pointer, display) =>
                clickButton(pointer, display, button, nPress),
            );
        yield resetPresses;

        return;
    }

    for (let press = 0; press < nPress; press++) {
        yield joinSteps(
            async () => {
                pressPointer(sequence);

                if (sequence.isDismissing) {
                    await scheduleNextFrame(widget);
                }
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

export { clickSteps, createClickSequence, createHeldSequence, click, dblClick, isSpinStep, tripleClick };
