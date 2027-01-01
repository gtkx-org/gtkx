import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { hasSignalListener } from "@gtkx/runtime/internal";
import type { Step } from "../act.js";
import type { UserEventState } from "./state.js";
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
    dropPointer,
    isPointerHandled,
    listensFor,
    mappedPath,
    type NativeGesture,
    type NativeStop,
    pointerGesturesFor,
    type PointerSequence,
    type PointerSequenceOptions,
    type PressOptions,
    pressPointer,
    type PressScope,
    pressTargetFor,
    releasePointer,
    restPointer,
} from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";
import { textClickGesture, textViewClickGesture } from "./text-click.js";

type ButtonScope = PressScope & { button: number };
type ClickScope = ButtonScope & { clicked: Gtk.Widget; isInternalAllowed: boolean };

type ClickTarget = {
    widget: Gtk.Widget;
    gestures: NativeGesture[];
    isClaiming: boolean;
    isHandling: boolean;
    native: NativeClick | null;
};

type SequenceOptions = Omit<PointerSequenceOptions, "modifiers" | "stopsFor">;
type GestureModel = (gesture: Gtk.GestureClick) => NativeGesture;
type SpinTypes = { step: Gtk.SpinType; page: Gtk.SpinType; limit: Gtk.SpinType };

const MENU_BAR_ITEM_TYPE_NAME = "GtkPopoverMenuBarItem";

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

const passiveClickGesture = (gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: (nPress, x, y) => {
        gesture.emit("pressed", nPress, x, y);
    },
    released: (nPress, x, y) => {
        gesture.emit("released", nPress, x, y);
    },
});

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

const switchClickGesture = (toggle: Gtk.Switch, gesture: Gtk.GestureClick): NativeGesture => ({
    ...passiveClickGesture(gesture),
    released: (_nPress, x, y) => {
        if (toggle.contains(x, y)) {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
            toggle.setActive(!toggle.getActive());
        }
    },
});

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

const isSpinStep = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Button && widget.getParent() instanceof Gtk.SpinButton;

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

const headerPressGesture = (gesture: Gtk.GestureClick): NativeGesture => ({
    gesture,
    pressed: () => {
        gesture.setState(Gtk.EventSequenceState.CLAIMED);
    },
    released: () => undefined,
});

const boxModifiers = (gesture: Gtk.GestureClick, isTouch: boolean): Gdk.ModifierType =>
    isTouch ? gesture.getCurrentEventState() ^ Gdk.ModifierType.CONTROL_MASK : gesture.getCurrentEventState();

const listBoxClickGesture = (pressed: RowInListBox, gesture: Gtk.GestureClick, isTouch: boolean): NativeGesture => {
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
                selectListBoxRow(pressed, boxModifiers(gesture, isTouch));
            }
        },
    };
};

const listBoxRowFor = (widget: Gtk.Widget): RowInListBox | null => {
    const parent = widget.getParent();

    return widget instanceof Gtk.ListBoxRow && parent instanceof Gtk.ListBox ? { row: widget, listBox: parent } : null;
};

const flowBoxClickGesture = (pressed: ChildInFlowBox, gesture: Gtk.GestureClick, isTouch: boolean): NativeGesture => {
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
                selectFlowBoxChild(pressed, boxModifiers(gesture, isTouch));
            }
        },
    };
};

const flowBoxChildFor = (widget: Gtk.Widget): ChildInFlowBox | null => {
    const parent = widget.getParent();

    return widget instanceof Gtk.FlowBoxChild && parent instanceof Gtk.FlowBox
        ? { child: widget, flowBox: parent }
        : null;
};

const isExpanderTitle = (widget: Gtk.Widget): boolean => {
    const box = widget.getParent();

    return box?.getParent() instanceof Gtk.Expander && box.getFirstChild() === widget;
};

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

const itemGestureFor = (widget: Gtk.Widget): GestureModel | null => {
    if (isMenuItem(widget)) {
        return (gesture) => menuItemClickGesture(widget, gesture);
    }

    return getWidgetTypeName(widget) === MENU_BAR_ITEM_TYPE_NAME || isExpanderTitle(widget)
        ? passiveClickGesture
        : null;
};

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

const internalGestureFor = (widget: Gtk.Widget): GestureModel | null => {
    if (widget instanceof Gtk.Notebook) {
        return null;
    }

    return widget instanceof Gtk.Range
        ? (gesture) => focusingClickGesture(widget, gesture, Gtk.EventSequenceState.CLAIMED)
        : pressClaimingGesture;
};

const ownClickGestures = (
    widget: Gtk.Widget,
    target: Gtk.Widget,
    button: number = Gdk.BUTTON_PRIMARY,
): Gtk.GestureClick[] =>
    queryAllControllers(widget, Gtk.GestureClick).filter(
        (gesture) => listensFor(gesture, button) && !hasSignalListener(gesture) && runsFor(gesture, widget, target),
    );

const boxClickGesturesFor = (widget: Gtk.Widget, { target, isTouch }: PressScope): NativeGesture[] => {
    const row = listBoxRowFor(widget);

    if (row !== null) {
        return ownClickGestures(row.listBox, target).map((gesture) => listBoxClickGesture(row, gesture, isTouch));
    }

    const child = flowBoxChildFor(widget);

    return child === null
        ? []
        : ownClickGestures(child.flowBox, target).map((gesture) => flowBoxClickGesture(child, gesture, isTouch));
};

const knownGesturesFor = (widget: Gtk.Widget, scope: ButtonScope): NativeGesture[] => {
    const { target, button } = scope;

    if (button !== Gdk.BUTTON_PRIMARY && !isSpinStep(widget)) {
        return [];
    }

    const model = knownGestureFor(widget);

    return [
        ...boxClickGesturesFor(widget, scope),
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

const authoredTargetFor = (widget: Gtk.Widget, scope: PressScope): ClickTarget | null =>
    pointerGesturesFor(widget, scope).some((gesture) => listensFor(gesture, Gdk.BUTTON_PRIMARY))
        ? gestureTarget(widget, [], false)
        : null;

const gestureTargetFor = (widget: Gtk.Widget, scope: ClickScope): ClickTarget | null => {
    if (widget instanceof Gtk.WindowHandle) {
        return { widget, gestures: [], isClaiming: true, isHandling: false, native: null };
    }

    const known = knownGesturesFor(widget, scope);

    if (known.length > 0) {
        return gestureTarget(widget, known, true);
    }

    const authored = authoredTargetFor(widget, scope);
    const model = scope.isInternalAllowed ? internalGestureFor(widget) : null;

    if (authored !== null || model === null) {
        return authored;
    }

    const internal = ownClickGestures(widget, scope.target).map(model);

    return internal.length > 0 ? gestureTarget(widget, internal, false) : null;
};

const clickTargetFor = (widget: Gtk.Widget, scope: ClickScope): ClickTarget | null => {
    if (isClickTransparent(widget) || !receivesEventsFor(widget, Gtk.PropagationLimit.SAME_NATIVE, scope.target)) {
        return authoredTargetFor(widget, scope);
    }

    const native = nativeClickFor(widget, widget === scope.clicked);

    if (native !== null) {
        return { widget, gestures: [], isClaiming: !isTab(widget), isHandling: true, native };
    }

    return gestureTargetFor(widget, scope);
};

const nextClickWidget = (current: Gtk.Widget, target: ClickTarget | null): Gtk.Widget | null =>
    target?.isClaiming === true ? null : current.getParent();

const collectClickTargets = (press: ButtonScope, clicked: Gtk.Widget): ClickTarget[] => {
    const { target } = press;
    const targets: ClickTarget[] = [];
    let current: Gtk.Widget | null = target;

    while (current !== null) {
        const scope = { ...press, clicked, isInternalAllowed: clicked.isAncestor(current) && targets.length === 0 };
        const clickTarget = clickTargetFor(current, scope);
        const next = nextClickWidget(current, clickTarget);

        if (clickTarget !== null) {
            targets.push(clickTarget);
        }

        current = next;
    }

    return targets;
};

const collectHeldTargets = (press: ButtonScope): ClickTarget[] => {
    const { target, button } = press;

    return [target, ...ancestors(target)]
        .filter((widget) => receivesEventsFor(widget, Gtk.PropagationLimit.SAME_NATIVE, target))
        .map((widget) =>
            gestureTarget(
                widget,
                isColumnHeader(widget) && button === Gdk.BUTTON_PRIMARY
                    ? ownClickGestures(widget, target).map(headerPressGesture)
                    : knownGesturesFor(widget, press),
                true,
            ),
        );
};

const isPressedThrough = (widget: Gtk.Widget, target: Gtk.Widget): boolean =>
    widget instanceof Gtk.Window ||
    widget instanceof Gtk.WindowHandle ||
    widget instanceof Adw.NavigationView ||
    (widget instanceof Gtk.Notebook &&
        ancestors(target).some((ancestor) => ancestor.getParent() === widget && ancestor instanceof Gtk.Stack));

const isClickedThrough = (widget: Gtk.Widget, target: Gtk.Widget, button: number): boolean =>
    isPressedThrough(widget, target) || (button === Gdk.BUTTON_PRIMARY && isClickTransparent(widget));

const reachesLibraryGesture = (press: ButtonScope, clicked: Gtk.Widget): boolean => {
    const { target, button } = press;
    const isPrimary = button === Gdk.BUTTON_PRIMARY;

    for (const owner of mappedPath(target)) {
        if (isClickedThrough(owner, target, button)) {
            continue;
        }

        if (
            (isPrimary && nativeClickFor(owner, owner === clicked) !== null) ||
            knownGesturesFor(owner, press).length > 0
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

const createSequence = (
    state: UserEventState,
    widget: Gtk.Widget,
    options: SequenceOptions,
    collectTargets: (press: ButtonScope) => ClickTarget[],
): PointerSequence => {
    const { button = Gdk.BUTTON_PRIMARY, isTouch = false } = options;

    return createPointerSequence(state, widget, {
        ...options,
        modifiers: state.modifierState,
        stopsFor: (target) => collectTargets({ target, button, isTouch }).map(toNativeStop),
    });
};

const createClickSequence = (state: UserEventState, widget: Gtk.Widget, options: SequenceOptions): PointerSequence =>
    createSequence(state, widget, options, (press) =>
        press.button === Gdk.BUTTON_PRIMARY ? collectClickTargets(press, widget) : collectHeldTargets(press),
    );

const createHeldSequence = (state: UserEventState, widget: Gtk.Widget, options: SequenceOptions): PointerSequence =>
    createSequence(state, widget, options, collectHeldTargets);

const pressSteps = function* (sequence: PointerSequence, nPress: number): Generator<Step> {
    const { state, widget, button, isTouch, point } = sequence;

    yield* crossingSteps(() => {
        approachPress(sequence);
    });

    const target = pressTargetFor(widget, point);

    if (
        !isTouch &&
        reachesLibraryGesture({ target, button, isTouch }, widget) &&
        canUseDisplayPointer(state, widget, point)
    ) {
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

const clickSteps = function* (sequence: PointerSequence, nPress: number): Generator<Step> {
    try {
        yield* pressSteps(sequence, nPress);
    } finally {
        dropPointer(sequence);
    }
};

const deliverClick = async (
    state: UserEventState,
    target: Gtk.Accessible,
    nPress: number,
    { pointerType, ...options }: PressOptions,
): Promise<boolean> => {
    const { widget, at } = await locateTarget(target, options);
    const sequence = createClickSequence(state, widget, { point: at, isTouch: pointerType === "touch" });
    await wrapPointerSteps(widget, clickSteps(sequence, nPress));

    return isPointerHandled(sequence);
};

const click = (state: UserEventState, target: Gtk.Accessible, options: PressOptions = {}): Promise<boolean> =>
    deliverClick(state, target, 1, options);

const dblClick = (state: UserEventState, target: Gtk.Accessible, options: PressOptions = {}): Promise<boolean> =>
    deliverClick(state, target, 2, options);

const tripleClick = (state: UserEventState, target: Gtk.Accessible, options: PressOptions = {}): Promise<boolean> =>
    deliverClick(state, target, 3, options);

export { clickSteps, createClickSequence, createHeldSequence, click, dblClick, deliverClick, isSpinStep, tripleClick };
