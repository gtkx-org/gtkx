import type * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { runInAct } from "../act.js";
import { getConfig } from "../config.js";
import { delay, now } from "../timers.js";
import { ancestors } from "../traversal.js";
import { usageError } from "../usage-error.js";
import { queryAllControllers, runsFor } from "./controller.js";
import {
    clampToDisplay,
    closeDisplayPointer,
    type DisplayPointer,
    getAim,
    locateAim,
    moveTo,
    openDisplayPointer,
    pickUnderPointer,
    reach,
    setButton,
} from "./display-pointer.js";
import { wrapAimedEvent } from "./event-wrapper.js";
import { type Point, type PointerOptions, pointerPoint } from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";
import { isReorder, isReordering } from "./reorder.js";

/** A drag that rests on a widget with the button still pressed, which `whileOver` receives. */
type HeldDrag = {
    /**
     * The `Gtk.DragIcon` that follows the pointer. Queries on `screen` do not search it, so find what the app renders
     * into it with `within(icon)`. Reading it throws while GTK reorders an item, which it does without a drag.
     */
    readonly icon: Gtk.Widget;
    /**
     * Moves the drag onto a point of another widget, or its center, where it rests until it moves again or `whileOver`
     * ends and the button is released. The widget may have appeared since the drag began. Rejects when the pointer
     * cannot reach the widget as for {@link UserEvent.drop}.
     */
    moveTo: (target: Gtk.Accessible, options?: PointerOptions) => Promise<void>;
};

type WhileOver = (drag: HeldDrag) => unknown;

type DisplayDrag = {
    pointer: DisplayPointer;
    display: Gdk.Display;
    source: Gtk.Widget;
    at: Point;
    dragSources: Gtk.DragSource[];
    watchers: Map<Gtk.Widget, Gtk.DropControllerMotion>;
    drag: Gdk.Drag | null;
    isTaken: boolean | null;
    abandon: (() => void) | null;
};

const POLL_MS = 1;
const ROOT_WINDOW_DROP = "gtk-window-rootwindow-drop";
const ROOT_WINDOW_CONTENT = "application/x-rootwindow-drop";
const activeDrags: Set<() => Promise<void>> = new Set();
const PULL_MOVES = 5;

const endActiveDrags = async (): Promise<void> => {
    await Promise.all([...activeDrags].map((end) => end()));
};

const hasDropTarget = (widget: Gtk.Widget, drag: Gdk.Drag): boolean => {
    const isRootWindowContent = drag.getFormats().containMimeType(ROOT_WINDOW_CONTENT);

    return [widget, ...ancestors(widget)].some((owner) =>
        [...queryAllControllers(owner, Gtk.DropTarget), ...queryAllControllers(owner, Gtk.DropTargetAsync)].some(
            (controller) =>
                (isRootWindowContent || controller.getName() !== ROOT_WINDOW_DROP) &&
                runsFor(controller, owner, widget),
        ),
    );
};

const requireDropTarget = (drag: Gdk.Drag): void => {
    const widget = pickUnderPointer(drag.getDisplay());

    if (widget?.getNative() instanceof Gtk.Popover) {
        throw usageError(new Error("Cannot drop on a widget in a popover: Sway closes the popover when the drag ends"));
    }

    if (widget === null || !hasDropTarget(widget, drag)) {
        throw usageError(new Error("No drop target is attached to the widget the drag is over or its ancestors"));
    }
};

const waitUntil = async (isDone: () => boolean, failure: string): Promise<void> => {
    const deadline = now() + getConfig().asyncUtilTimeout;

    while (!isDone()) {
        if (now() >= deadline) {
            throw new Error(failure);
        }

        await delay(POLL_MS);
    }
};

const watchDrag = ({ watchers }: DisplayDrag, widget: Gtk.Widget): void => {
    const native = widget.getNative();

    if (native instanceof Gtk.Widget && !watchers.has(native)) {
        const watcher = new Gtk.DropControllerMotion();
        native.addController(watcher);
        watchers.set(native, watcher);
    }
};

const followDrag = (dragging: DisplayDrag, drag: Gdk.Drag): void => {
    dragging.drag = drag;

    drag.connect("dnd-finished", () => {
        dragging.isTaken = true;
    });

    drag.connect("cancel", () => {
        dragging.isTaken ??= false;
    });
};

const followBegunDrag = (dragging: DisplayDrag): boolean => {
    if (dragging.drag === null) {
        const drags = [
            ...dragging.dragSources.map((source) => source.getDrag()),
            ...dragging.watchers.values().map((watcher) => watcher.getDrop()?.getDrag() ?? null),
        ];

        const drag = drags.find((candidate) => candidate !== null) ?? null;

        if (drag !== null) {
            followDrag(dragging, drag);
        }
    }

    return dragging.drag !== null;
};

const hasEnded = ({ drag, isTaken }: DisplayDrag): boolean => drag === null || isTaken !== null;

const pullDrag = async (dragging: DisplayDrag, toward: Point): Promise<void> => {
    const deadline = now() + getConfig().asyncUtilTimeout;

    for (let move = 0; !followBegunDrag(dragging); move++) {
        if (move >= PULL_MOVES && now() >= deadline) {
            throw usageError(
                new Error("Neither the widget nor a drag source attached to it or its ancestors began a drag"),
            );
        }

        await moveTo(dragging.pointer, dragging.display, toward);
    }
};

const moveDrag = async (dragging: DisplayDrag, target: Gtk.Accessible, options?: PointerOptions): Promise<void> => {
    const { widget, at } = await locateTarget(target, options);

    await wrapAimedEvent(widget, at, async () => {
        const aim = getAim(widget, pointerPoint(widget, at));
        watchDrag(dragging, widget);

        if (!followBegunDrag(dragging) && !isReorder(dragging.source, widget)) {
            const { display } = dragging;
            await pullDrag(dragging, clampToDisplay(display, locateAim(display, dragging.at, aim) ?? aim.estimate));
        }

        dragging.at = await reach(dragging.pointer, aim);
    });
};

const getIcon = ({ drag }: DisplayDrag): Gtk.Widget => {
    if (drag === null) {
        throw usageError(new Error("The drag has no icon: GTK reorders the item without one"));
    }

    return Gtk.DragIcon.getForDrag(drag);
};

const holdDrag = async (dragging: DisplayDrag, whileOver: WhileOver): Promise<void> => {
    const abandoned = Promise.withResolvers<never>();

    dragging.abandon = () => {
        abandoned.reject(new Error("The test ended while whileOver held a drag"));
    };

    try {
        const held: HeldDrag = {
            get icon() {
                return getIcon(dragging);
            },
            moveTo: (target, options) => moveDrag(dragging, target, options),
        };

        await Promise.race([whileOver(held), abandoned.promise]);
    } finally {
        dragging.abandon = null;
    }

    await runInAct(() => moveTo(dragging.pointer, dragging.display, dragging.at));
};

const dropDrag = async (
    dragging: DisplayDrag,
    target: Gtk.Widget,
    options: PointerOptions,
    whileOver: WhileOver | undefined,
): Promise<boolean> => {
    const { pointer, display } = dragging;
    await moveDrag(dragging, target, options);

    if (whileOver !== undefined) {
        await holdDrag(dragging, whileOver);
    }

    followBegunDrag(dragging);

    if (dragging.drag !== null) {
        requireDropTarget(dragging.drag);
    }

    const isReordered = dragging.drag === null && isReordering(dragging.source);

    await runInAct(async () => {
        await setButton(pointer, display, false);
        await waitUntil(() => hasEnded(dragging), "The drop target did not finish the drop");
    });

    return dragging.isTaken ?? isReordered;
};

const endDrag = async (dragging: DisplayDrag): Promise<void> => {
    followBegunDrag(dragging);
    await closeDisplayPointer(dragging.pointer, dragging.display);

    for (const watcher of dragging.watchers.values()) {
        watcher.getWidget()?.removeController(watcher);
    }

    await waitUntil(() => hasEnded(dragging), "The drag did not end");
};

const withDisplayDrag = async <T>(source: Gtk.Widget, run: (dragging: DisplayDrag) => Promise<T>): Promise<T> => {
    const dragging: DisplayDrag = {
        pointer: await openDisplayPointer(),
        display: source.getDisplay(),
        source,
        at: { x: 0, y: 0 },
        dragSources: [],
        watchers: new Map(),
        drag: null,
        isTaken: null,
        abandon: null,
    };

    const ended = Promise.withResolvers<void>();

    const end = (): Promise<void> => {
        dragging.abandon?.();

        return ended.promise;
    };

    activeDrags.add(end);

    try {
        return await run(dragging);
    } finally {
        try {
            await runInAct(() => endDrag(dragging));
        } finally {
            activeDrags.delete(end);
            ended.resolve();
        }
    }
};

export {
    type DisplayDrag,
    dropDrag,
    endActiveDrags,
    followDrag,
    followBegunDrag,
    type HeldDrag,
    watchDrag,
    withDisplayDrag,
};
