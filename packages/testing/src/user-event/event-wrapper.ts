import * as Adw from "@gtkx/gi/adw";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { once } from "@gtkx/utils";
import { runStepsInAct, runWithActEnvironment, type Step } from "../act.js";
import { getConfig } from "../config.js";
import { formatRole } from "../role-helpers.js";
import { delay, now } from "../timers.js";
import { ancestors } from "../traversal.js";
import { getWidgetAccessibleName } from "../widget-accessible-properties.js";
import { getTypeTag, isDefaultWidgetName } from "../widget-getters.js";
import { isAllocated, isWindowBlockedByModal } from "../window-state.js";
import { usageError } from "../usage-error.js";
import { waitForMenuItemRest } from "./menu-item.js";

const NOT_SENSITIVE = "it is not sensitive (the widget or one of its ancestors is disabled)";
const NOT_ROOTED = "it is not inside a toplevel (it was removed from the widget tree, or was never added to one)";
const WINDOW_NOT_VISIBLE = "its window is not visible (it was hidden, or it was never shown)";
const WINDOW_NOT_ALLOCATED = "its window has not been allocated a size";
const NOT_MAPPED = "it is not mapped (it is not shown on screen, e.g. it is hidden or on a non-visible page)";
const POPUP_NOT_ALLOCATED = "the popover it is in has not been allocated a size";
const BLOCKED_BY_MODAL = "its window is blocked by a modal window holding the grab";
const NOT_LAID_OUT = "GTK has not laid it out";
const NOT_TARGETABLE = "it cannot receive pointer input (its can-target property is off)";
const ACTIONABLE_HOP_MS = 1;

type Failure = { reason: string; pointerTarget: Gtk.Widget | null };
type FailureFinder = (widget: Gtk.Widget) => Failure | null;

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
    const accessibleName = attribute("accessible-name", getWidgetAccessibleName(widget));
    const role = attribute("role", formatRole(widget.getAccessibleRole()));

    return `<${getTypeTag(widget)}${accessibleName}${widgetNameAttribute(widget)}${role}>`;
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

const describePointerTarget = (target: Gtk.Widget | null): string =>
    target === null
        ? ""
        : `; a pointer there lands on ${describeWidget(target)}, its nearest ancestor that can receive pointer input`;

const blocked = (reason: string | null): Failure | null => (reason === null ? null : { reason, pointerTarget: null });

/** The widget and its ancestors up to its native, such as the popover it is in, from which GTK picks pointer targets. */
const getPickChain = (widget: Gtk.Widget): Gtk.Widget[] => {
    const chain = [widget, ...ancestors(widget)];

    return chain.slice(0, chain.findIndex((current) => current instanceof Gtk.Native) + 1);
};

const isUntargetable = (widget: Gtk.Widget): boolean => !widget.getCanTarget();

const findPointerFailure = (widget: Gtk.Widget): Failure | null => {
    const chain = getPickChain(widget);
    const blocker = chain.find(isUntargetable);

    if (blocker === undefined) {
        return null;
    }

    const pointerTarget = chain[chain.findLastIndex(isUntargetable) + 1] ?? null;

    return {
        reason: describePointerBlocker(widget, blocker) + describePointerTarget(pointerTarget),
        pointerTarget,
    };
};

const findEventActionabilityFailure = (widget: Gtk.Widget): Failure | null => blocked(findActionabilityFailure(widget));

/**
 * Creates the check of a pointer helper, which also waits for the first layout of a widget without a size. A layout can
 * leave the widget without one, so the frame after the check first met the widget that way ends the wait.
 */
const createPointerFailureFinder = (): FailureFinder => {
    let isLaidOut = false;

    const awaitLayout = once((widget: Gtk.Widget): void => {
        widget.addTickCallback(() => {
            isLaidOut = true;

            return GLib.SOURCE_REMOVE;
        });
    });

    return (widget) => {
        const failure = findEventActionabilityFailure(widget);

        if (failure !== null || isLaidOut || isAllocated(widget)) {
            return failure ?? findPointerFailure(widget);
        }

        awaitLayout(widget);

        return blocked(NOT_LAID_OUT);
    };
};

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

/**
 * The widget a real pointer would reach in place of the target of a refused pointer helper: the nearest ancestor
 * that can receive pointer input, when the error says the target is inside one that cannot.
 */
const getPointerTarget = (reason: unknown): Gtk.Widget | null =>
    (reason instanceof Error ? pointerTargets.get(reason) : undefined) ?? null;

/** Waits until the widget that `findWidget` returns by then can receive input, and returns that widget. */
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

/** Waits until a pointer could reach the widget, as {@link wrapPointerEvent} does. */
const waitForPointer = (widget: Gtk.Widget): Promise<Gtk.Widget> =>
    runWithActEnvironment(false, () => waitForActionable(() => widget, createPointerFailureFinder()));

/** Waits until the widget that `findWidget` returns by then can receive keys, as {@link wrapEvent} does. */
const waitForKeys = (findWidget: () => Gtk.Widget): Promise<Gtk.Widget> =>
    runWithActEnvironment(false, async () => {
        await waitForMenuItemRest();

        return waitForActionable(findWidget, findEventActionabilityFailure);
    });

const dispatchAfter = (wait: () => Promise<Gtk.Widget>, steps: Iterable<Step>): Promise<void> =>
    runWithActEnvironment(false, async () => {
        await wait();
        await runStepsInAct(steps);
    });

/**
 * Runs the steps in turn once the pointer has rested on the menu item it last moved over and the widget can receive
 * input, as {@link runStepsInAct} does.
 */
const wrapEvent = (widget: Gtk.Widget, steps: Iterable<Step>): Promise<void> =>
    dispatchAfter(() => waitForKeys(() => widget), steps);

/**
 * Runs the steps in turn, as {@link runStepsInAct} does, once the widget can receive input and a pointer could reach it:
 * GTK has laid it out, and it is not behind an open Adwaita dialog or inside a widget of its window or popover whose
 * can-target property is off.
 */
const wrapPointerEvent = (widget: Gtk.Widget, ...steps: Step[]): Promise<void> => wrapPointerSteps(widget, steps);

/** Like {@link wrapPointerEvent}, for steps that depend on what the ones before them did. */
const wrapPointerSteps = (widget: Gtk.Widget, steps: Iterable<Step>): Promise<void> =>
    dispatchAfter(() => waitForPointer(widget), steps);

/**
 * Joins steps between which React commits only the state their handlers set as they run, and GTK lays out nothing: a
 * click's release must land on the widget that took its press, even one that an animation moves.
 */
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
    joinSteps,
    waitForKeys,
    waitForPointer,
    wrapEvent,
    wrapPointerEvent,
    wrapPointerSteps,
};
