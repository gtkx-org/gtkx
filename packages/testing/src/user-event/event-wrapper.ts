import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { future } from "virtual:gtkx-config";
import { runStepsInAct, runWithActEnvironment, type Step } from "../act.js";
import { getConfig } from "../config.js";
import { readMaskedText } from "../editable.js";
import { scheduleNextFrame } from "../frame-sync.js";
import { formatRole } from "../role-helpers.js";
import { delay, now } from "../timers.js";
import { ancestors } from "../traversal.js";
import { usageError } from "../usage-error.js";
import { getWidgetAccessibleName } from "../widget-accessible-properties.js";
import { getTypeTag, isDefaultWidgetName } from "../widget-getters.js";
import { isAllocated, isWindowBlockedByModal } from "../window-state.js";
import { isPointerTarget } from "./display-pointer.js";
import { waitForMenuItemRest } from "./menu-item.js";
import { getNativeWidget, pointerPoint, type PointerOptions, pointInWidget } from "./pointer-sequence.js";
import { activateWindow, waitForActivation } from "./window-activation.js";

type Failure = { reason: string; pointerTarget: Gtk.Widget | null };
type FailureFinder = (widget: Gtk.Widget) => Failure | null;

const NOT_SENSITIVE = "it is not sensitive (the widget or one of its ancestors is disabled)";
const NOT_ROOTED = "it is not inside a toplevel (it was removed from the widget tree, or was never added to one)";
const WINDOW_NOT_VISIBLE = "its window is not visible (it was hidden, or it was never shown)";
const WINDOW_NOT_ALLOCATED = "its window has not been allocated a size";
const NOT_MAPPED = "it is not mapped (it is not shown on screen, e.g. it is hidden or on a non-visible page)";
const POPUP_NOT_ALLOCATED = "the popover it is in has not been allocated a size";
const BLOCKED_BY_MODAL = "its window is blocked by a modal window holding the grab";
const NOT_TARGETABLE = "it cannot receive pointer input (its can-target property is off)";

const NOT_UNDER_POINT =
    "a pointer at that point lands on another widget, as when the widget is scrolled out of view or covered";

const OUTSIDE_INPUT_AREA = "the point is outside the area in which it takes the pointer";
const ACTIONABLE_HOP_MS = 1;
const pointerTargets: WeakMap<Error, Gtk.Widget> = new WeakMap();

const findWindowActionabilityFailure = (window: Gtk.Window): string | null => {
    if (!window.getVisible()) {
        return WINDOW_NOT_VISIBLE;
    }

    if (!isAllocated(window)) {
        return WINDOW_NOT_ALLOCATED;
    }

    if (isWindowBlockedByModal(window)) {
        return BLOCKED_BY_MODAL;
    }

    return null;
};

const findRootActionabilityFailure = (root: Gtk.Root): string | null =>
    root instanceof Gtk.Window ? findWindowActionabilityFailure(root) : null;

const findActionabilityFailure = (widget: Gtk.Widget): string | null => {
    if (!widget.isSensitive()) {
        return NOT_SENSITIVE;
    }

    const root = widget.getRoot();

    if (root === null) {
        return NOT_ROOTED;
    }

    const rootFailure = findRootActionabilityFailure(root);

    if (rootFailure !== null) {
        return rootFailure;
    }

    if (!widget.getMapped()) {
        return NOT_MAPPED;
    }

    const native = widget.getNative();

    if (native instanceof Gtk.Widget && !isAllocated(native)) {
        return POPUP_NOT_ALLOCATED;
    }

    return findDialogFailure(widget);
};

const attribute = (key: string, value: string | null): string => (value === null ? "" : ` ${key}="${value}"`);

const widgetNameAttribute = (widget: Gtk.Accessible): string => {
    const name = widget instanceof Gtk.Widget ? widget.getName() : null;

    return attribute("name", name === null || isDefaultWidgetName(widget, name) ? null : name);
};

const describeWidget = (widget: Gtk.Accessible): string => {
    const accessibleName = attribute("accessible-name", getWidgetAccessibleName(widget, readMaskedText));
    const role = attribute("role", formatRole(widget.getAccessibleRole()));

    return `<${getTypeTag(widget)}${accessibleName}${widgetNameAttribute(widget)}${role}>`;
};

const holdsFocus = (widget: Gtk.Widget): boolean => {
    const focus = widget.getRoot()?.getFocus();

    return focus?.getMapped() === true && (focus === widget || focus.isAncestor(widget));
};

const getVisibleDialog = (widget: Gtk.Widget): Adw.Dialog | null => {
    const root = widget.getRoot();

    return root instanceof Adw.Window || root instanceof Adw.ApplicationWindow ? root.getVisibleDialog() : null;
};

const isBehindDialog = (widget: Gtk.Widget, dialog: Adw.Dialog | null): dialog is Adw.Dialog =>
    dialog !== null && widget !== dialog && !widget.isAncestor(dialog) && !dialog.isAncestor(widget);

const findDialogFailure = (widget: Gtk.Widget): string | null => {
    const dialog = getVisibleDialog(widget);

    return isBehindDialog(widget, dialog) ? `it is behind the modal dialog ${describeWidget(dialog)}` : null;
};

const describePointerBlocker = (widget: Gtk.Widget, blocker: Gtk.Widget): string => {
    if (blocker === widget) {
        return NOT_TARGETABLE;
    }

    return `it is inside ${describeWidget(blocker)}, which cannot receive pointer input (its can-target property is off)`;
};

const describeLanding = (target: Gtk.Widget | null): string =>
    target === null ? "" : `; a pointer there lands on ${describeWidget(target)}`;

const blocked = (reason: string | null): Failure | null => (reason === null ? null : { reason, pointerTarget: null });

const getPickChain = (widget: Gtk.Widget): Gtk.Widget[] => {
    const chain = [widget, ...ancestors(widget)];

    return chain.slice(0, chain.findIndex((current) => current instanceof Gtk.Native) + 1);
};

const getCoveredContent = (layer: Gtk.Widget): Gtk.Widget | null => {
    if (layer instanceof Adw.BottomSheet) {
        return layer.getOpen() && layer.getModal() ? layer.getContent() : null;
    }

    return layer instanceof Adw.OverlaySplitView && layer.getCollapsed() && layer.getShowSidebar()
        ? layer.getContent()
        : null;
};

const findLayerFailure = (widget: Gtk.Widget): Failure | null => {
    const chain = getPickChain(widget);

    const layer = chain.find((current) => {
        const content = getCoveredContent(current);

        return content !== null && chain.includes(content);
    });

    if (layer === undefined) {
        return null;
    }

    const cover = layer instanceof Adw.BottomSheet ? "open sheet" : "overlay sidebar";

    return blocked(`it is behind the ${cover} of ${describeWidget(layer)}`);
};

const isUntargetable = (widget: Gtk.Widget): boolean => !widget.getCanTarget();

const findPointerFailure = (widget: Gtk.Widget): Failure | null => {
    const chain = getPickChain(widget);
    const blocker = chain.find(isUntargetable);

    if (blocker === undefined) {
        return null;
    }

    const pointerTarget = chain[chain.findLastIndex(isUntargetable) + 1] ?? null;
    const ancestry = pointerTarget === null ? "" : ", its nearest ancestor that can receive pointer input";

    return {
        reason: describePointerBlocker(widget, blocker) + describeLanding(pointerTarget) + ancestry,
        pointerTarget,
    };
};

const findEventActionabilityFailure = (widget: Gtk.Widget): Failure | null => blocked(findActionabilityFailure(widget));

const findKeyActionabilityFailure: FailureFinder = (widget) =>
    findEventActionabilityFailure(widget) ?? (holdsFocus(widget) ? null : findLayerFailure(widget));

const findPointerActionabilityFailure: FailureFinder = (widget) =>
    findEventActionabilityFailure(widget) ?? findLayerFailure(widget) ?? findPointerFailure(widget);

const createAimFailureFinder =
    (at: PointerOptions): FailureFinder =>
    (widget) =>
        findPointerActionabilityFailure(widget) ??
        blocked(isPointerTarget(widget, pointerPoint(widget, at)) ? null : NOT_UNDER_POINT);

const findMissFailure = (widget: Gtk.Widget, at: PointerOptions): Failure | null => {
    const point = pointerPoint(widget, at);
    const native = getNativeWidget(widget);

    if (
        native === null ||
        widget.getWidth() === 0 ||
        widget.getHeight() === 0 ||
        widget.pick(point.x, point.y, Gtk.PickFlags.DEFAULT) !== null
    ) {
        return null;
    }

    const { x, y } = pointInWidget(widget, point, native);
    const pointerTarget = native.pick(x, y, Gtk.PickFlags.DEFAULT);

    return { reason: OUTSIDE_INPUT_AREA + describeLanding(pointerTarget), pointerTarget };
};

const createPressFailureFinder =
    (at: PointerOptions): FailureFinder =>
    (widget) =>
        findPointerActionabilityFailure(widget) ?? (future.v3MissedPressErrors ? findMissFailure(widget, at) : null);

const actionabilityError = (widget: Gtk.Widget, timeout: number, failure: Failure): Error => {
    const error = usageError(
        new Error(
            `Cannot dispatch user event: ${describeWidget(widget)} did not become actionable ` +
                `within ${String(timeout)}ms because ${failure.reason}`,
        ),
    );

    if (failure.pointerTarget !== null) {
        pointerTargets.set(error, failure.pointerTarget);
    }

    return error;
};

const getPointerTarget = (reason: unknown): Gtk.Widget | null =>
    (reason instanceof Error ? pointerTargets.get(reason) : undefined) ?? null;

const waitForActionable = async (findWidget: () => Gtk.Widget, findFailure: FailureFinder): Promise<Gtk.Widget> => {
    const timeout = getConfig().actionabilityTimeout;
    const deadline = now() + timeout;
    let widget = findWidget();
    let failure = findFailure(widget);

    while (failure !== null && now() < deadline) {
        await delay(ACTIONABLE_HOP_MS);
        widget = findWidget();
        failure = findFailure(widget);
    }

    if (failure !== null) {
        throw actionabilityError(widget, timeout, failure);
    }

    return widget;
};

const waitForPointer = (
    widget: Gtk.Widget,
    findFailure: FailureFinder = findPointerActionabilityFailure,
): Promise<Gtk.Widget> =>
    runWithActEnvironment(false, async () => {
        await waitForActionable(() => widget, findPointerActionabilityFailure);
        await scheduleNextFrame(widget);

        return waitForActionable(() => widget, findFailure);
    });

const waitForKeys = (findWidget: () => Gtk.Widget): Promise<Gtk.Widget> =>
    runWithActEnvironment(false, async () => {
        await waitForMenuItemRest();
        await waitForActivation();

        return waitForActionable(findWidget, findKeyActionabilityFailure);
    });

const settlingActivation = function* (steps: Iterable<Step>): Generator<Step> {
    yield* steps;
    yield waitForActivation;
};

const inActiveWindow = function* (widget: Gtk.Widget, steps: Iterable<Step>): Generator<Step> {
    const window = widget.getRoot();

    if (future.v3WindowActivation && window instanceof Gtk.Window && !window.isActive()) {
        yield () => activateWindow(window);
    }

    yield* steps;
};

const dispatchAfter = (wait: () => Promise<Gtk.Widget>, steps: Iterable<Step>): Promise<void> =>
    runWithActEnvironment(false, async () => {
        await wait();
        await runStepsInAct(future.v3WindowActivation ? settlingActivation(steps) : steps);
    });

const wrapEvent = (widget: Gtk.Widget, steps: Iterable<Step>): Promise<void> =>
    dispatchAfter(() => waitForKeys(() => widget), inActiveWindow(widget, steps));

const wrapPointerEvent = (widget: Gtk.Widget, ...steps: Step[]): Promise<void> => wrapPointerSteps(widget, steps);

const wrapAimedEvent = (widget: Gtk.Widget, at: PointerOptions, ...steps: Step[]): Promise<void> =>
    dispatchAfter(() => waitForPointer(widget, createAimFailureFinder(at)), steps);

const wrapPointerSteps = (widget: Gtk.Widget, steps: Iterable<Step>): Promise<void> =>
    dispatchAfter(() => waitForPointer(widget), steps);

const wrapPress = (widget: Gtk.Widget, at: PointerOptions | undefined, steps: Iterable<Step>): Promise<void> =>
    dispatchAfter(() => waitForPointer(widget, createPressFailureFinder(at ?? {})), inActiveWindow(widget, steps));

const joinSteps =
    (...steps: Step[]): Step =>
    async () => {
        for (const step of steps) {
            await step();
        }
    };

export {
    describeWidget,
    getPointerTarget,
    getVisibleDialog,
    holdsFocus,
    joinSteps,
    waitForKeys,
    waitForPointer,
    wrapAimedEvent,
    wrapEvent,
    wrapPointerEvent,
    wrapPointerSteps,
    wrapPress,
};
