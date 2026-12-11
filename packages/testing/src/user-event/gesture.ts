import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { t, toValue, toValueHandle, wrapHandle } from "@gtkx/runtime/internal";
import { once } from "@gtkx/utils";
import { runInAct } from "../act.js";
import { type ControllerConstructor, findControllerOwner } from "./controller.js";
import { dispatchOnOrCreateControllers } from "./dispatch.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import {
    createPointerSequence,
    emitToHandlers,
    holdPointer,
    movePointer,
    patchMethods,
    type PointerSequence,
    pressPointer,
    releasePointer,
} from "./pointer-sequence.js";
import { usageError } from "../usage-error.js";
import { emitTabViewExtraDrop, isTabViewTab } from "./tab-view-click.js";

/** The value delivered to a drop target: a primitive (converted to a GObject.Value) or an explicit GObject.Value. */
type DropContent = string | number | boolean | GObject.Value;

/** Options for a drop: the point in the target widget the content is dropped at. */
type DropOptions = {
    /** Horizontal coordinate in the target widget, in pixels; defaults to the middle of its width. */
    x?: number;
    /** Vertical coordinate in the target widget, in pixels; defaults to the middle of its height. */
    y?: number;
};

/** A drag offset relative to the drag start point. */
type DragOffset = {
    /** Horizontal distance from the drag start point, in pixels. */
    x: number;
    /** Vertical distance from the drag start point, in pixels. */
    y: number;
};

/**
 * Options for a drag gesture: the button, the starting point, the number of interpolated drag updates, or explicit
 * intermediate offsets emitted before the final one.
 */
type DragOptions = {
    /** The pressed button, such as `Gdk.BUTTON_MIDDLE`; defaults to the primary button. */
    button?: number;
    /** Horizontal coordinate the drag begins at; defaults to 0. */
    startX?: number;
    /** Vertical coordinate the drag begins at; defaults to 0. */
    startY?: number;
    /** Number of evenly interpolated drag updates, the last of which is the requested offset; defaults to 2. */
    steps?: number;
    /** Explicit intermediate offsets emitted before the requested one, used instead of `steps`. */
    offsets?: DragOffset[];
};

/** A two-finger gesture, which a single pointer never begins. */
type TouchGesture = Gtk.GestureRotate | Gtk.GestureZoom;

const SWIPE_SECONDS = 0.1;

const buildDropValue = (content: DropContent): GObject.Value => {
    if (content instanceof GObject.Value) {
        return content;
    }

    const handle = typeof content === "number" ? toValue(t.float64, content) : toValueHandle(content);

    return wrapHandle(handle, GObject.Value);
};

const toOwnerPoint = (widget: Gtk.Widget, owner: Gtk.Widget, x: number, y: number): DragOffset => {
    if (widget === owner) {
        return { x, y };
    }

    const [isComputed, translated] = widget.computePoint(owner, new Graphene.Point({ x, y }));

    return isComputed ? { x: translated.x, y: translated.y } : { x, y };
};

/** Enters a widget. */
const hover = (widget: Gtk.Widget): Promise<void> =>
    dispatchOnOrCreateControllers(widget, Gtk.EventControllerMotion, (controller) => {
        controller.emit("enter", 0, 0);
    });

/** Leaves a widget. */
const unhover = (widget: Gtk.Widget): Promise<void> =>
    dispatchOnOrCreateControllers(widget, Gtk.EventControllerMotion, (controller) => {
        controller.emit("leave");
    });

/**
 * Runs `begin`, `update` with the change, then `end` on the two-finger gestures of the widget or its nearest ancestor
 * that has one, each in its own act scope. The gestures report the widget's center as their bounding box center.
 */
const touch = <T extends TouchGesture>(
    widget: Gtk.Widget,
    type: ControllerConstructor<T>,
    change: (gesture: T) => void,
): Promise<void> => {
    const owner = once(() => findControllerOwner(widget, type));
    const step = (emit: (gesture: T) => void) => (): void => {
        const { widget: ownerWidget, controllers } = owner();
        const center = toOwnerPoint(widget, ownerWidget, widget.getWidth() / 2, widget.getHeight() / 2);

        for (const gesture of controllers) {
            const restore = patchMethods<TouchGesture>(gesture, {
                getBoundingBoxCenter: () => [true, center.x, center.y],
            });

            try {
                emit(gesture);
            } finally {
                restore();
            }
        }
    };

    return wrapPointerEvent(
        widget,
        step((gesture) => {
            emitToHandlers(gesture, "begin");
        }),
        step((gesture) => {
            emitToHandlers(gesture, "update");
            change(gesture);
        }),
        step((gesture) => {
            emitToHandlers(gesture, "end");
        }),
    );
};

/** Rotates a widget's gestures. */
const rotate = (widget: Gtk.Widget, angle: number, deltaAngle: number = angle): Promise<void> =>
    touch(widget, Gtk.GestureRotate, (gesture) => {
        gesture.emit("angle-changed", angle, deltaAngle);
    });

/** Zooms a widget's gestures. */
const zoom = (widget: Gtk.Widget, scale: number): Promise<void> =>
    touch(widget, Gtk.GestureZoom, (gesture) => {
        gesture.emit("scale-changed", scale);
    });

/**
 * Presses the pointer on the widget, then runs `steps` and releases it, each in its own act scope, once a gesture of
 * the given type on the widget or an ancestor can receive it.
 */
const runPointerSequence = (
    widget: Gtk.Widget,
    type: ControllerConstructor<Gtk.GestureSingle>,
    sequence: PointerSequence,
    steps: (() => void)[],
): Promise<void> =>
    wrapPointerEvent(
        widget,
        () => {
            findControllerOwner(widget, type);
            pressPointer(sequence);
        },
        ...steps,
        () => {
            releasePointer(sequence);
        },
    );

/** Swipes a widget's gestures. */
const swipe = (widget: Gtk.Widget, velocityX: number, velocityY: number): Promise<void> => {
    const sequence = createPointerSequence(widget, { velocity: { x: velocityX, y: velocityY } });

    return runPointerSequence(widget, Gtk.GestureSwipe, sequence, [
        () => {
            movePointer(sequence, { x: velocityX * SWIPE_SECONDS, y: velocityY * SWIPE_SECONDS });
        },
    ]);
};

/** Long-presses a widget. */
const longPress = (widget: Gtk.Widget, x = 0, y = 0): Promise<void> => {
    const sequence = createPointerSequence(widget, { point: { x, y } });

    return runPointerSequence(widget, Gtk.GestureLongPress, sequence, [
        () => {
            holdPointer(sequence);
        },
    ]);
};

const resolveDragUpdates = (dx: number, dy: number, options: DragOptions): DragOffset[] => {
    if (options.offsets) {
        return [...options.offsets, { x: dx, y: dy }];
    }

    const steps = Math.max(1, Math.floor(options.steps ?? 2));
    const updates: DragOffset[] = [];

    for (let i = 1; i <= steps; i++) {
        updates.push({ x: (dx * i) / steps, y: (dy * i) / steps });
    }

    return updates;
};

/** Drags a widget by an offset. */
const drag = async (widget: Gtk.Widget, dx: number, dy: number, options: DragOptions = {}): Promise<void> => {
    if (widget instanceof Gtk.Range) {
        throw usageError(
            new TypeError(
                "userEvent.drag cannot drive a Gtk.Range's built-in slider " +
                    "(its drag reads pointer coordinates from the display); " +
                    "use userEvent.slide(range, value) or userEvent.keyboard for sliders",
            ),
        );
    }

    const sequence = createPointerSequence(widget, {
        button: options.button,
        point: { x: options.startX ?? 0, y: options.startY ?? 0 },
    });

    await runPointerSequence(
        widget,
        Gtk.GestureDrag,
        sequence,
        resolveDragUpdates(dx, dy, options).map((offset) => () => {
            movePointer(sequence, offset);
        }),
    );
};

type DropSite = {
    owner: Gtk.Widget;
    targets: Gtk.DropTarget[];
    point: DragOffset;
};

const PREFERRED_DROP_ACTIONS = [Gdk.DragAction.COPY, Gdk.DragAction.MOVE, Gdk.DragAction.LINK];

const resolveDropSite = (target: Gtk.Widget, options: DropOptions): DropSite => {
    const owner = findControllerOwner(target, Gtk.DropTarget);

    return {
        owner: owner.widget,
        targets: owner.controllers,
        point: toOwnerPoint(
            target,
            owner.widget,
            options.x ?? target.getWidth() / 2,
            options.y ?? target.getHeight() / 2,
        ),
    };
};

const preferredDropAction = (actions: Gdk.DragAction): Gdk.DragAction =>
    PREFERRED_DROP_ACTIONS.find((action) => (actions & action) !== 0) ?? Gdk.DragAction.NONE;

/** Drops `value` with the actions both sides support; with none in common, GDK never offers the drop to the target. */
const emitDrop = (
    site: DropSite,
    dropTarget: Gtk.DropTarget,
    value: GObject.Value,
    offeredActions: Gdk.DragAction,
): boolean => {
    const actions = dropTarget.getActions() & offeredActions;

    if (actions === 0) {
        return false;
    }

    if (isTabViewTab(site.owner)) {
        return emitTabViewExtraDrop(site.owner, value, preferredDropAction(actions));
    }

    return dropTarget.emit("drop", value, site.point.x, site.point.y);
};

/** Drops `content` on each drop target of `target`, offering `offeredActions`, or every action a target accepts. */
const didEmitAcceptedDrop = (
    target: Gtk.Widget,
    content: DropContent,
    options: DropOptions,
    offeredActions?: Gdk.DragAction,
): boolean => {
    const site = resolveDropSite(target, options);
    let isAccepted = false;

    for (const dropTarget of site.targets) {
        isAccepted =
            emitDrop(site, dropTarget, buildDropValue(content), offeredActions ?? dropTarget.getActions()) ||
            isAccepted;
    }

    return isAccepted;
};

type ActiveDrag = {
    source: Gtk.DragSource;
    drag: Gdk.Drag;
};

type DragEnvironment = {
    surface: Gdk.Surface;
    device: Gdk.Device;
    fallback: Gdk.ContentProvider | undefined;
};

const resolveDragEnvironment = (widget: Gtk.Widget, content: DropContent | undefined): DragEnvironment => {
    const surface = widget.getNative()?.getSurface() ?? null;
    const device = widget.getDisplay().getDefaultSeat()?.getPointer() ?? null;

    if (surface === null || device === null) {
        throw usageError(new Error("The drag source has no surface or pointer device"));
    }

    return {
        surface,
        device,
        fallback: content === undefined ? undefined : Gdk.ContentProvider.newForValue(buildDropValue(content)),
    };
};

const beginDragSource = (source: Gtk.DragSource, environment: DragEnvironment): ActiveDrag => {
    const provider = source.emit("prepare", 0, 0) ?? source.getContent() ?? environment.fallback;

    if (provider === undefined) {
        throw usageError(new Error("The drag source did not provide content"));
    }

    const drag = Gdk.Drag.begin(environment.surface, environment.device, provider, source.getActions(), 0, 0);

    if (drag === null) {
        throw usageError(new Error("The display refused to begin the drag"));
    }

    return { source, drag };
};

const offeredActionsOf = (activeDrags: ActiveDrag[]): Gdk.DragAction =>
    activeDrags.reduce((actions, { drag }) => actions | drag.getActions(), Gdk.DragAction.NONE);

const endDragSources = (activeDrags: ActiveDrag[], isAccepted: boolean): void => {
    for (const { source, drag } of activeDrags) {
        drag.dropDone(isAccepted);
        source.emit("drag-end", drag, false);
    }
};

const beginDragSources = (
    widget: Gtk.Widget,
    sources: Gtk.DragSource[],
    content: DropContent | undefined,
): ActiveDrag[] => {
    const environment = resolveDragEnvironment(widget, content);
    const activeDrags: ActiveDrag[] = [];

    try {
        for (const source of sources) {
            const active = beginDragSource(source, environment);
            activeDrags.push(active);
            source.emit("drag-begin", active.drag);
        }
    } catch (error) {
        endDragSources(activeDrags, false);
        throw error;
    }

    return activeDrags;
};

const didEmitProviderValue = (drag: Gdk.Drag, target: Gtk.DropTarget, site: DropSite): boolean => {
    const provider = drag.getContent();
    const formats = target.getFormats();
    const type = formats === null ? GObject.TYPE_INVALID : formats.matchGtype(provider.refFormats());

    if (type === GObject.TYPE_INVALID) {
        return false;
    }

    const value = new GObject.Value();
    value.init(type);
    provider.getValue(value);

    return emitDrop(site, target, value, drag.getActions());
};

const didEmitProviderDrop = (target: Gtk.Widget, drags: ActiveDrag[], options: DropOptions): boolean => {
    const site = resolveDropSite(target, options);

    return drags.some(({ drag }) => site.targets.some((dropTarget) => didEmitProviderValue(drag, dropTarget, site)));
};

/** Drops content on a widget. */
const drop = (widget: Gtk.Widget, content: DropContent, options: DropOptions = {}): Promise<void> =>
    wrapPointerEvent(widget, () => {
        didEmitAcceptedDrop(widget, content, options);
    });

/** Drags content from one widget and drops it on another. */
const dragAndDrop = async (
    source: Gtk.Widget,
    target: Gtk.Widget,
    content?: DropContent,
    options: DropOptions = {},
): Promise<void> => {
    let activeDrags: ActiveDrag[] = [];
    let isAccepted = false;

    try {
        await wrapPointerEvent(source, () => {
            const owner = findControllerOwner(source, Gtk.DragSource);
            activeDrags = beginDragSources(owner.widget, owner.controllers, content);
        });

        await wrapPointerEvent(target, () => {
            isAccepted =
                content === undefined
                    ? didEmitProviderDrop(target, activeDrags, options)
                    : didEmitAcceptedDrop(target, content, options, offeredActionsOf(activeDrags));
        });
    } finally {
        await runInAct(() => {
            endDragSources(activeDrags, isAccepted);
        });
    }
};

export {
    hover,
    unhover,
    rotate,
    zoom,
    swipe,
    longPress,
    drag,
    drop,
    dragAndDrop,
    type DropContent,
    type DropOptions,
    type DragOffset,
    type DragOptions,
};
