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
import { wrapPointerEvent } from "./event-wrapper.js";
import { type Point, type PointerOptions, pointerPoint } from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";
import { isReorder, isReordering } from "./reorder.js";

/** A drag that rests on a widget with the button still pressed, which `whileOver` receives. */
type HeldDrag = {
    /**
     * Moves the drag onto a point of another widget, or its center, where it rests until it moves again or `whileOver`
     * ends and the button is released. The widget may have appeared since the drag began. Rejects when the pointer
     * cannot reach the widget as for {@link UserEvent.drop}.
     */
    moveTo: (target: Gtk.Accessible, options?: PointerOptions) => Promise<void>;
};

/** Runs while a drag rests on its target. */
type WhileOver = (drag: HeldDrag) => unknown;

/** A drag the headless display's pointer makes, from before the press until GTK has ended it. */
type DisplayDrag = {
    pointer: DisplayPointer;
    display: Gdk.Display;
    /** The widget the pointer presses to begin the drag. */
    source: Gtk.Widget;
    /** Where the pointer rests on the display. */
    at: Point;
    /** The drag sources that can begin the drag, none when the widget begins it itself. */
    dragSources: Gtk.DragSource[];
    /** The controllers that see a drag over the windows and popovers it can cross, by the widget they are on. */
    watchers: Map<Gtk.Widget, Gtk.DropControllerMotion>;
    drag: Gdk.Drag | null;
    /** Whether a drop target took the drop, once the drag has ended. */
    isTaken: boolean | null;
    /** Ends the wait for `whileOver`, while it runs. */
    abandon: (() => void) | null;
};

const POLL_MS = 1;
// Every GtkWindow carries this drop target, which takes only X11 root-window drops and no app content.
const ROOT_WINDOW_DROP = "gtk-window-rootwindow-drop";

/** What ends each drag in progress, and settles once the drag has ended. */
const activeDrags: Set<() => Promise<void>> = new Set();

/** Ends the drags still in progress, such as one whose `whileOver` never settles, without a drop. */
const endActiveDrags = async (): Promise<void> => {
    await Promise.all([...activeDrags].map((end) => end()));
};

const hasDropTarget = (widget: Gtk.Widget): boolean =>
    [widget, ...ancestors(widget)].some((owner) =>
        [...queryAllControllers(owner, Gtk.DropTarget), ...queryAllControllers(owner, Gtk.DropTargetAsync)].some(
            (controller) => controller.getName() !== ROOT_WINDOW_DROP && runsFor(controller, owner, widget),
        ),
    );

/**
 * Rejects unless a drop target of the widget under the pointer or of an ancestor runs for a drop there, and the drop
 * can reach it: Sway closes a popover when a drag ends, before the drop.
 */
const requireDropTarget = (display: Gdk.Display): void => {
    const widget = pickUnderPointer(display);

    if (widget?.getNative() instanceof Gtk.Popover) {
        throw usageError(new Error("Cannot drop on a widget in a popover: Sway closes the popover when the drag ends"));
    }

    if (widget === null || !hasDropTarget(widget)) {
        throw usageError(new Error("No drop target is attached to the widget the drag is over or its ancestors"));
    }
};

/** Waits until GTK has done something, polling it, and rejects when it has not within `asyncUtilTimeout`. */
const waitUntil = async (isDone: () => boolean, failure: string): Promise<void> => {
    const deadline = now() + getConfig().asyncUtilTimeout;

    while (!isDone()) {
        if (now() >= deadline) {
            throw new Error(failure);
        }

        await delay(POLL_MS);
    }
};

/** Watches the window or popover a widget is in for a drag that enters it. */
const watchDrag = ({ watchers }: DisplayDrag, widget: Gtk.Widget): void => {
    const native = widget.getNative();

    if (native instanceof Gtk.Widget && !watchers.has(native)) {
        const watcher = new Gtk.DropControllerMotion();
        native.addController(watcher);
        watchers.set(native, watcher);
    }
};

/** Follows a drag that has begun until GDK ends it, which emits `cancel` after `dnd-finished` too. */
const followDrag = (dragging: DisplayDrag, drag: Gdk.Drag): void => {
    dragging.drag = drag;
    drag.connect("dnd-finished", () => {
        dragging.isTaken = true;
    });
    drag.connect("cancel", () => {
        dragging.isTaken ??= false;
    });
};

/**
 * Follows the drag from when a drag source has begun it, or GTK sees it over a watched window, and returns whether it
 * has begun.
 */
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

/** Whether GDK has ended the drag, or none has begun. */
const hasEnded = ({ drag, isTaken }: DisplayDrag): boolean => drag === null || isTaken !== null;

/**
 * More moves than it takes until a widget has begun its drag, the compositor has started it and GTK has received where
 * it is.
 */
const PULL_MOVES = 5;

/**
 * Moves the pressed pointer toward a point of the display until the widget it pressed begins a drag, as a tab does once
 * the pointer is far enough from its tab bar. Rejects when none has begun after `asyncUtilTimeout` and at least
 * `PULL_MOVES` moves, as each move waits for a frame, which takes long on a slow machine.
 */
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

/**
 * Moves the drag onto a point of the target, or its center, where that was before the drag could move the target, as a
 * tab bar makes room for a tab over it.
 */
const moveDrag = async (dragging: DisplayDrag, target: Gtk.Accessible, options?: PointerOptions): Promise<void> => {
    const { widget, at } = await locateTarget(target, options);

    await wrapPointerEvent(widget, async () => {
        const aim = getAim(widget, pointerPoint(widget, at));
        watchDrag(dragging, widget);

        if (!followBegunDrag(dragging) && !isReorder(dragging.source, widget)) {
            const { display } = dragging;
            await pullDrag(dragging, clampToDisplay(display, locateAim(display, dragging.at, aim) ?? aim.estimate));
        }

        dragging.at = await reach(dragging.pointer, aim);
    });
};

/**
 * Runs `whileOver`, and rejects before it settles when the drag has to end first. Then the pointer moves in place, so
 * that GTK finds a widget that has taken the place of the one under it.
 */
const holdDrag = async (dragging: DisplayDrag, whileOver: WhileOver): Promise<void> => {
    const abandoned = Promise.withResolvers<never>();
    dragging.abandon = () => {
        abandoned.reject(new Error("The test ended while whileOver held a drag"));
    };

    try {
        const held: HeldDrag = { moveTo: (target, options) => moveDrag(dragging, target, options) };
        await Promise.race([whileOver(held), abandoned.promise]);
    } finally {
        dragging.abandon = null;
    }

    await runInAct(() => moveTo(dragging.pointer, dragging.display, dragging.at));
};

/**
 * Moves the drag onto a point of the target, runs `whileOver` while it rests there and releases the button where the
 * drag is by then. Returns whether a drop target took the drop, or GTK reordered the dragged tab or column.
 */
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

    if (followBegunDrag(dragging)) {
        requireDropTarget(display);
    }

    const isReordered = dragging.drag === null && isReordering(dragging.source);
    await runInAct(async () => {
        await setButton(pointer, display, false);
        await waitUntil(() => hasEnded(dragging), "The drop target did not finish the drop");
    });

    return dragging.isTaken ?? isReordered;
};

/** Ends a drag that is still in progress without a drop, and removes the pointer from the display. */
const endDrag = async (dragging: DisplayDrag): Promise<void> => {
    followBegunDrag(dragging);
    await closeDisplayPointer(dragging.pointer, dragging.display);

    for (const watcher of dragging.watchers.values()) {
        watcher.getWidget()?.removeController(watcher);
    }

    await waitUntil(() => hasEnded(dragging), "The drag did not end");
};

/** Adds a pointer to the headless display for a drag from the source, and removes it once `run` has settled. */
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
