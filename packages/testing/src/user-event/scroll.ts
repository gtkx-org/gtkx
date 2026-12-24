import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { hasSignalListener } from "@gtkx/runtime/internal";
import { scheduleNextFrame } from "../frame-sync.js";
import { usageError } from "../usage-error.js";
import { queryAllControllers, runsFor } from "./controller.js";
import { turnWheel } from "./display-pointer.js";
import { canUseDisplayPointer, useDisplayPointer } from "./display-press.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import { locateTarget } from "./pointer-target.js";
import {
    approachPointer,
    crossingSteps,
    mappedPath,
    patchMethods,
    type PointerOptions,
    pressTargetFor,
} from "./pointer-sequence.js";
import type { UserEventState } from "./state.js";

/** A scroll along each axis, in wheel notches for scroll controllers and in pixels for a scrolled window. */
type ScrollDelta = {
    /** Notches or pixels to the right; a negative value scrolls left. */
    x?: number | undefined;
    /** Notches or pixels down; a negative value scrolls up. */
    y?: number | undefined;
};

type Scroll = { x: number; y: number; modifiers: Gdk.ModifierType };

/** What a discrete scroll controller keeps of wheel input on one axis: the part not yet emitted, and the last input. */
type DiscreteAxis = { pending: number; last: number };

const NOTHING_SCROLLS =
    "Nothing on the widget or its ancestors receives the scroll, such as a Gtk.ScrolledWindow or a " +
    "Gtk.EventControllerScroll";

/** GTK's own widgets whose scroll controllers read only the scroll's deltas, which a scroll without an event can give. */
const NOTCH_TAKERS = [Gtk.SpinButton, Gtk.Range, Gtk.ScaleButton, Gtk.Calendar, Gtk.ComboBox];

const discreteAxes: WeakMap<Gtk.EventControllerScroll, [DiscreteAxis, DiscreteAxis]> = new WeakMap();

const isOwnController = (controller: Gtk.EventControllerScroll): boolean => !hasSignalListener(controller);

const isKnownController = (controller: Gtk.EventControllerScroll, owner: Gtk.Widget): boolean =>
    !isOwnController(controller) ||
    owner instanceof Gtk.ScrolledWindow ||
    NOTCH_TAKERS.some((type) => owner instanceof type);

const isReached = (controller: Gtk.EventControllerScroll, owner: Gtk.Widget, target: Gtk.Widget): boolean =>
    runsFor(controller, owner, target) && isKnownController(controller, owner);

/** The scroll controllers of a widget that a scroll on `target` reaches, in the order GTK runs them. */
const scrollControllersFor = (owner: Gtk.Widget, target: Gtk.Widget): Gtk.EventControllerScroll[] =>
    queryAllControllers(owner, Gtk.EventControllerScroll).filter((controller) => isReached(controller, owner, target));

/**
 * Turns wheel input on one axis into whole notches as GTK's discrete scroll controllers do: input in a new direction
 * drops what is left of the old one, and half a notch or more emits a notch.
 */
const takeNotches = (axis: DiscreteAxis, delta: number): number => {
    if (delta !== 0) {
        if (Math.sign(delta) !== Math.sign(axis.last)) {
            axis.pending = 0;
        }

        axis.last = delta;
    }

    axis.pending += delta;

    if (Math.abs(axis.pending) < 0.5) {
        return 0;
    }

    const notches = Math.trunc(axis.pending) || Math.sign(axis.pending);
    axis.pending -= notches;

    return notches;
};

const discreteAxesFor = (controller: Gtk.EventControllerScroll): [DiscreteAxis, DiscreteAxis] => {
    const axes = discreteAxes.get(controller) ?? [
        { pending: 0, last: 0 },
        { pending: 0, last: 0 },
    ];
    discreteAxes.set(controller, axes);

    return axes;
};

/**
 * Runs a scroll controller for a wheel scroll as GTK does: its flags drop the axes it does not scroll, a discrete
 * controller emits whole notches, and it emits `scroll` when a notch is left on an axis, which handles the scroll when
 * its handler returns true. Its handlers read the held modifiers and the wheel's unit.
 */
const emitNotches = (controller: Gtk.EventControllerScroll, { x, y, modifiers }: Scroll): boolean => {
    const flags = controller.getFlags();

    if ((flags & Gtk.EventControllerScrollFlags.BOTH_AXES) === 0) {
        return false;
    }

    let dx = (flags & Gtk.EventControllerScrollFlags.HORIZONTAL) === 0 ? 0 : x;
    let dy = (flags & Gtk.EventControllerScrollFlags.VERTICAL) === 0 ? 0 : y;

    if ((flags & Gtk.EventControllerScrollFlags.DISCRETE) !== 0) {
        const [horizontal, vertical] = discreteAxesFor(controller);
        dx = takeNotches(horizontal, dx);
        dy = takeNotches(vertical, dy);
    }

    if (dx === 0 && dy === 0) {
        return false;
    }

    const restore = patchMethods<Gtk.EventControllerScroll>(controller, {
        getCurrentEventState: () => modifiers,
        getUnit: () => Gdk.ScrollUnit.WHEEL,
    });

    try {
        return controller.emit("scroll", dx, dy);
    } finally {
        restore();
    }
};

const stepToward = (adjustment: Gtk.Adjustment, target: number, step: number): number => {
    const value = adjustment.getValue();
    adjustment.setValue(value < target ? Math.min(value + step, target) : Math.max(value - step, target));

    return adjustment.getValue();
};

const rampTo = (adjustment: Gtk.Adjustment, target: number, step: number): void => {
    let value = adjustment.getValue();

    while (value !== target) {
        const moved = stepToward(adjustment, target, step);

        if (moved === value) {
            return;
        }

        value = moved;
    }
};

/** Adds pixels to an adjustment a page at a time, and returns whether its value changed. */
const moveBy = (adjustment: Gtk.Adjustment, delta: number): boolean => {
    const start = adjustment.getValue();
    const pageSize = adjustment.getPageSize();
    rampTo(adjustment, start + delta, pageSize > 0 ? pageSize : Math.abs(delta));

    return adjustment.getValue() !== start;
};

const mayScroll = (scrollbar: Gtk.Widget, policy: Gtk.PolicyType): boolean =>
    scrollbar.getChildVisible() || policy === Gtk.PolicyType.EXTERNAL;

type ScrolledAxis = { adjustment: Gtk.Adjustment; delta: number };

/**
 * The axes of a scrolled window that a scroll moves along, or null when the window leaves the scroll to its ancestors.
 * As in GTK, Shift swaps the axes, the window moves along each axis that shows a scrollbar, and it leaves alone a
 * scroll that runs along an axis without a scrollbar before the swap.
 */
const findScrolledAxes = (window: Gtk.ScrolledWindow, { x, y, modifiers }: Scroll): ScrolledAxis[] | null => {
    const horizontal = {
        adjustment: window.getHadjustment(),
        isScrollable: mayScroll(window.getHscrollbar(), window.hscrollbarPolicy),
    };
    const vertical = {
        adjustment: window.getVadjustment(),
        isScrollable: mayScroll(window.getVscrollbar(), window.vscrollbarPolicy),
    };
    const [dx, dy] = (modifiers & Gdk.ModifierType.SHIFT_MASK) === 0 ? [x, y] : [y, x];
    const axes = [
        { ...horizontal, delta: dx },
        { ...vertical, delta: dy },
    ].filter(({ delta, isScrollable }) => delta !== 0 && isScrollable);
    const isTaken = (x !== 0 || y !== 0) && (x === 0 || horizontal.isScrollable) && (y === 0 || vertical.isScrollable);

    return axes.length > 0 || isTaken ? axes : null;
};

/**
 * Scrolls a scrolled window by pixels where its own scroll controller scrolls it by notches, and returns whether it
 * took the scroll: it leaves the scroll to its ancestors when an axis it moves along already shows its end.
 */
const scrollWindow = (window: Gtk.ScrolledWindow, scroll: Scroll): boolean =>
    findScrolledAxes(window, scroll)
        ?.map(({ adjustment, delta }) => moveBy(adjustment, delta))
        .every(Boolean) ?? false;

const canMoveBy = ({ adjustment, delta }: ScrolledAxis): boolean =>
    delta > 0
        ? adjustment.getValue() < adjustment.getUpper() - adjustment.getPageSize()
        : adjustment.getValue() > adjustment.getLower();

/**
 * Runs a scroll controller and returns whether it handled the scroll. A scrolled window's own scroll controllers
 * scroll it by pixels in the bubble phase, and leave a wheel scroll alone in the capture phase.
 */
const handleScroll = (controller: Gtk.EventControllerScroll, owner: Gtk.Widget, scroll: Scroll): boolean => {
    if (owner instanceof Gtk.ScrolledWindow && isOwnController(controller)) {
        return controller.getPropagationPhase() === Gtk.PropagationPhase.BUBBLE && scrollWindow(owner, scroll);
    }

    return emitNotches(controller, scroll);
};

/**
 * Delivers a scroll along GTK's propagation path for the target, capture, target, then bubble phase, until a
 * controller handles it, and returns whether one did.
 */
const deliverScroll = (target: Gtk.Widget, scroll: Scroll): boolean => {
    const path = mappedPath(target);

    if (!path.some((owner) => scrollControllersFor(owner, target).length > 0)) {
        throw usageError(new Error(NOTHING_SCROLLS));
    }

    const visit = (owner: Gtk.Widget, phase: Gtk.PropagationPhase): boolean =>
        scrollControllersFor(owner, target).some(
            (controller) => controller.getPropagationPhase() === phase && handleScroll(controller, owner, scroll),
        );

    return (
        path.toReversed().some((owner) => visit(owner, Gtk.PropagationPhase.CAPTURE)) ||
        path.some(
            (owner) =>
                (owner === target && visit(owner, Gtk.PropagationPhase.TARGET)) ||
                visit(owner, Gtk.PropagationPhase.BUBBLE),
        )
    );
};

const ignoresWheel = (widget: Gtk.Widget): boolean =>
    widget instanceof Adw.Carousel && !(widget.getAllowScrollWheel() && widget.getInteractive());

/**
 * Whether the widget has a scroll controller of a widget library that takes a mouse wheel and that GTKX does not
 * model, such as a carousel's. A swipeable widget has one more, which takes a touchpad only.
 */
const hasLibraryScrolling = (owner: Gtk.Widget, target: Gtk.Widget): boolean =>
    !ignoresWheel(owner) &&
    queryAllControllers(owner, Gtk.EventControllerScroll).filter(
        (controller) => !isKnownController(controller, owner) && runsFor(controller, owner, target),
    ).length > (owner instanceof Adw.Swipeable ? 1 : 0);

/**
 * Whether a scroll on `target` reaches a widget library's scroll controller that GTKX does not model before a widget
 * of GTK's it scrolls. Its handler reads the event, so only a real one runs it.
 */
const reachesLibraryScrolling = (target: Gtk.Widget, scroll: Scroll): boolean => {
    const taker = mappedPath(target).find(
        (owner) =>
            hasLibraryScrolling(owner, target) ||
            (owner instanceof Gtk.ScrolledWindow
                ? findScrolledAxes(owner, scroll)?.every(canMoveBy)
                : NOTCH_TAKERS.some((type) => owner instanceof type)),
    );

    return taker !== undefined && hasLibraryScrolling(taker, target);
};

/** The whole notches a mouse wheel turns to scroll by a delta, rounded away from zero. */
const toNotches = (delta: number): number => Math.sign(delta) * Math.ceil(Math.abs(delta));

/** Turns the mouse wheel over a point of the widget, or its center, and returns whether anything handled the scroll. */
const scroll = async (
    state: UserEventState,
    target: Gtk.Accessible,
    delta: ScrollDelta,
    options: PointerOptions = {},
): Promise<boolean> => {
    const { widget, at } = await locateTarget(target, options);
    let isHandled = false;

    await wrapPointerEvent(
        widget,
        ...crossingSteps(() => {
            approachPointer(state, widget, at);
        }),
        async () => {
            state.hideTooltip?.();
            const scrolled = { x: delta.x ?? 0, y: delta.y ?? 0, modifiers: state.modifierState };
            const scrollTarget = pressTargetFor(widget, at);

            if (reachesLibraryScrolling(scrollTarget, scrolled) && canUseDisplayPointer(state, widget, at)) {
                isHandled = true;
                await useDisplayPointer(state, widget, at, (pointer, display) =>
                    turnWheel(pointer, display, { x: toNotches(scrolled.x), y: toNotches(scrolled.y) }),
                );
            } else {
                isHandled = deliverScroll(scrollTarget, scrolled);
                await scheduleNextFrame(widget);
            }
        },
    );

    return isHandled;
};

export { scroll, type ScrollDelta };
