import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { hasSignalListener } from "@gtkx/runtime/internal";
import type { UserEventState } from "./state.js";
import { scheduleNextFrame } from "../frame-sync.js";
import { usageError } from "../usage-error.js";
import { queryAllControllers, runsFor } from "./controller.js";
import { turnWheel } from "./display-pointer.js";
import { canUseDisplayPointer, useDisplayPointer } from "./display-press.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import {
    approachPointer,
    crossingSteps,
    mappedPath,
    patchMethods,
    type PointerOptions,
    pressTargetFor,
} from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";

/** A scroll along each axis, in wheel notches for scroll controllers and in pixels for a scrolled window. */
type ScrollDelta = {
    /** Notches or pixels to the right; a negative value scrolls left. */
    x?: number | undefined;
    /** Notches or pixels down; a negative value scrolls up. */
    y?: number | undefined;
};

type Scroll = { x: number; y: number; modifiers: Gdk.ModifierType };
type DiscreteAxis = { pending: number; last: number };
type ScrolledAxis = { adjustment: Gtk.Adjustment; delta: number };

const NOTHING_SCROLLS =
    "Nothing on the widget or its ancestors receives the scroll, such as a Gtk.ScrolledWindow or a " +
    "Gtk.EventControllerScroll";

const NOTCH_TAKERS = [Gtk.SpinButton, Gtk.Range, Gtk.ScaleButton, Gtk.Calendar, Gtk.ComboBox];
const discreteAxes: WeakMap<Gtk.EventControllerScroll, [DiscreteAxis, DiscreteAxis]> = new WeakMap();

const isOwnController = (controller: Gtk.EventControllerScroll): boolean => !hasSignalListener(controller);

const isKnownController = (controller: Gtk.EventControllerScroll, owner: Gtk.Widget): boolean =>
    !isOwnController(controller) ||
    owner instanceof Gtk.ScrolledWindow ||
    NOTCH_TAKERS.some((type) => owner instanceof type);

const isReached = (controller: Gtk.EventControllerScroll, owner: Gtk.Widget, target: Gtk.Widget): boolean =>
    runsFor(controller, owner, target) && isKnownController(controller, owner);

const scrollControllersFor = (owner: Gtk.Widget, target: Gtk.Widget): Gtk.EventControllerScroll[] =>
    queryAllControllers(owner, Gtk.EventControllerScroll).filter((controller) => isReached(controller, owner, target));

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

const moveBy = (adjustment: Gtk.Adjustment, delta: number): boolean => {
    const start = adjustment.getValue();
    const pageSize = adjustment.getPageSize();
    rampTo(adjustment, start + delta, pageSize > 0 ? pageSize : Math.abs(delta));

    return adjustment.getValue() !== start;
};

const mayScroll = (scrollbar: Gtk.Widget, policy: Gtk.PolicyType): boolean =>
    scrollbar.getChildVisible() || policy === Gtk.PolicyType.EXTERNAL;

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

const scrollWindow = (window: Gtk.ScrolledWindow, scroll: Scroll): boolean =>
    findScrolledAxes(window, scroll)
        ?.map(({ adjustment, delta }) => moveBy(adjustment, delta))
        .every(Boolean) ?? false;

const canMoveBy = ({ adjustment, delta }: ScrolledAxis): boolean =>
    delta > 0
        ? adjustment.getValue() < adjustment.getUpper() - adjustment.getPageSize()
        : adjustment.getValue() > adjustment.getLower();

const handleScroll = (controller: Gtk.EventControllerScroll, owner: Gtk.Widget, scroll: Scroll): boolean => {
    if (owner instanceof Gtk.ScrolledWindow && isOwnController(controller)) {
        return controller.getPropagationPhase() === Gtk.PropagationPhase.BUBBLE && scrollWindow(owner, scroll);
    }

    return emitNotches(controller, scroll);
};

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

const hasLibraryScrolling = (owner: Gtk.Widget, target: Gtk.Widget): boolean =>
    !ignoresWheel(owner) &&
    queryAllControllers(owner, Gtk.EventControllerScroll).filter(
        (controller) => !isKnownController(controller, owner) && runsFor(controller, owner, target),
    ).length > (owner instanceof Adw.Swipeable ? 1 : 0);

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

const toNotches = (delta: number): number => Math.sign(delta) * Math.ceil(Math.abs(delta));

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
