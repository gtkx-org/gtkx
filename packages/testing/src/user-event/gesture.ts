import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, type JsValue } from "@gtkx/runtime";
import { t, toValue, wrapHandle } from "@gtkx/runtime/internal";
import { once } from "@gtkx/utils";
import { runInAct } from "../act.js";
import { type ControllerConstructor, findControllerOwner } from "./controller.js";
import { createDropSequence, type DropSequence, dropAt, enterDrop, leaveDrop, moveDrop } from "./drop-sequence.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import {
    createPointerSequence,
    emitToHandlers,
    holdPointer,
    hoverPointer,
    movePointer,
    patchMethods,
    type PointerOptions,
    type PointerSequence,
    pressPointer,
    releasePointer,
    restPointer,
    unhoverPointer,
} from "./pointer-sequence.js";
import type { UserEventState } from "./state.js";
import { usageError } from "../usage-error.js";

/**
 * The content a drag offers: a `GObject.Value`, or a value GTKX converts to one, such as a string, a boxed instance
 * like a `Gdk.FileList`, or a GObject like a `Gdk.Texture` or a `Gio.File`. A number is offered as a double. A GObject
 * is offered as its class, each of its parent classes below `GObject.Object` and each interface it implements, so a
 * drop target that asks for any of these types accepts it.
 */
type DropContent = GObject.Value | Exclude<JsValue, null>;

/** Options for a drop: the point in the target widget the content is dropped at. */
type DropOptions = {
    /** Horizontal coordinate in the target widget, in pixels; defaults to the middle of its width. */
    x?: number | undefined;
    /** Vertical coordinate in the target widget, in pixels; defaults to the middle of its height. */
    y?: number | undefined;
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
    button?: number | undefined;
    /** Horizontal coordinate the drag begins at; defaults to 0. */
    startX?: number | undefined;
    /** Vertical coordinate the drag begins at; defaults to 0. */
    startY?: number | undefined;
    /** Number of evenly interpolated drag updates, the last of which is the requested offset; defaults to 2. */
    steps?: number | undefined;
    /** Explicit intermediate offsets emitted before the requested one, used instead of `steps`. */
    offsets?: DragOffset[] | undefined;
};

/**
 * A point of a stylus stroke and the axes the tool reports there, named after `Gdk.AxisUse`. GDK reports pressure,
 * distance, rotation and the slider from 0 to 1, and tilt from -1 to 1.
 */
type StylusSample = {
    /** Horizontal coordinate in the widget, in pixels. */
    x: number;
    /** Vertical coordinate in the widget, in pixels. */
    y: number;
    /** The pressure of the tip, read as `Gdk.AxisUse.PRESSURE`. */
    pressure?: number;
    /** The tilt along the horizontal axis, read as `Gdk.AxisUse.XTILT`. */
    xtilt?: number;
    /** The tilt along the vertical axis, read as `Gdk.AxisUse.YTILT`. */
    ytilt?: number;
    /** The distance from the tablet, read as `Gdk.AxisUse.DISTANCE`. */
    distance?: number;
    /** The rotation of the tool, read as `Gdk.AxisUse.ROTATION`. */
    rotation?: number;
    /** The position of the tool's slider, read as `Gdk.AxisUse.SLIDER`. */
    slider?: number;
    /** The position of the tool's wheel, read as `Gdk.AxisUse.WHEEL`. */
    wheel?: number;
};

/** Options for a stylus stroke: the tool that draws it. */
type StylusOptions = {
    /** The kind of tool, such as `Gdk.DeviceToolType.ERASER`; defaults to a pen. */
    toolType?: Gdk.DeviceToolType;
};

type StylusAxis = Exclude<keyof StylusSample, "x" | "y">;

const STYLUS_AXES: [StylusAxis, Gdk.AxisUse, Gdk.AxisFlags][] = [
    ["pressure", Gdk.AxisUse.PRESSURE, Gdk.AxisFlags.PRESSURE],
    ["xtilt", Gdk.AxisUse.XTILT, Gdk.AxisFlags.XTILT],
    ["ytilt", Gdk.AxisUse.YTILT, Gdk.AxisFlags.YTILT],
    ["distance", Gdk.AxisUse.DISTANCE, Gdk.AxisFlags.DISTANCE],
    ["rotation", Gdk.AxisUse.ROTATION, Gdk.AxisFlags.ROTATION],
    ["slider", Gdk.AxisUse.SLIDER, Gdk.AxisFlags.SLIDER],
    ["wheel", Gdk.AxisUse.WHEEL, Gdk.AxisFlags.WHEEL],
];

/** A two-finger gesture, which a single pointer never begins. */
type TouchGesture = Gtk.GestureRotate | Gtk.GestureZoom;

const SWIPE_SECONDS = 0.1;

const toOwnerPoint = (widget: Gtk.Widget, owner: Gtk.Widget, x: number, y: number): DragOffset => {
    if (widget === owner) {
        return { x, y };
    }

    const [isComputed, translated] = widget.computePoint(owner, new Graphene.Point({ x, y }));

    return isComputed ? { x: translated.x, y: translated.y } : { x, y };
};

/** Moves the pointer onto a point of the widget, or its center. */
const hover = (state: UserEventState, widget: Gtk.Widget, options: PointerOptions = {}): Promise<void> =>
    wrapPointerEvent(widget, () => {
        hoverPointer(state, widget, options);
    });

/** Moves the pointer off the widget. */
const unhover = (state: UserEventState, widget: Gtk.Widget): Promise<void> =>
    wrapPointerEvent(widget, () => {
        unhoverPointer(state, widget);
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
 * Presses the pointer on the widget, then runs `steps`, releases it and leaves it until the double-click time runs
 * out, each in its own act scope, once a gesture of the given type on the widget or an ancestor can receive it.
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
        () => {
            restPointer(sequence);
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

/** The tool drawing a stroke, which has the axes some sample of the stroke gives. */
const strokeToolOf = (samples: StylusSample[], options: StylusOptions): Gdk.DeviceTool => {
    let axes = 0;

    for (const [name, , flag] of STYLUS_AXES) {
        if (samples.some((sample) => sample[name] !== undefined)) {
            axes |= flag;
        }
    }

    return new Gdk.DeviceTool({ toolType: options.toolType ?? Gdk.DeviceToolType.PEN, axes });
};

/** Moves the tool's axes to a sample, as a tablet does: an axis the sample omits keeps its value. */
const reportAxes = (sequence: PointerSequence, sample: StylusSample): void => {
    for (const [name, axis] of STYLUS_AXES) {
        const value = sample[name];

        if (value !== undefined) {
            sequence.axes.set(axis, value);
        }
    }
};

/** Draws a stroke on a widget with a stylus. */
const stylus = async (widget: Gtk.Widget, samples: StylusSample[], options: StylusOptions = {}): Promise<void> => {
    const [first, ...rest] = samples;

    if (first === undefined) {
        throw usageError(new TypeError("A stylus stroke needs at least one sample"));
    }

    const sequence = createPointerSequence(widget, { point: first, tool: strokeToolOf(samples, options) });
    reportAxes(sequence, first);

    await runPointerSequence(
        widget,
        Gtk.GestureStylus,
        sequence,
        rest.map((sample) => () => {
            reportAxes(sequence, sample);
            movePointer(sequence, { x: sample.x - first.x, y: sample.y - first.y });
        }),
    );
};

const objectTypesOf = (object: GObject.Object): GObject.Type[] => {
    const type = getInstanceType(object);
    const classes: GObject.Type[] = [];

    for (let current = type; current !== GObject.TYPE_OBJECT; current = GObject.typeParent(current)) {
        classes.push(current);
    }

    return [...classes, ...GObject.typeInterfaces(type)];
};

const objectProviderOf = (object: GObject.Object): Gdk.ContentProvider =>
    Gdk.ContentProvider.newUnion(
        objectTypesOf(object).map((type) => {
            const value = new GObject.Value();
            value.init(type);
            value.setObject(object);

            return Gdk.ContentProvider.newForValue(value);
        }),
    );

const dropProviderOf = (content: DropContent): Gdk.ContentProvider => {
    if (content instanceof GObject.Object) {
        return objectProviderOf(content);
    }

    return Gdk.ContentProvider.newForValue(
        typeof content === "number" ? wrapHandle(toValue(t.float64, content), GObject.Value) : content,
    );
};

const dropPoint = (widget: Gtk.Widget, options: DropOptions): DragOffset => ({
    x: options.x ?? widget.getWidth() / 2,
    y: options.y ?? widget.getHeight() / 2,
});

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
        fallback: content === undefined ? undefined : dropProviderOf(content),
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

/** The content the drags offer together. */
const dragContentOf = (activeDrags: ActiveDrag[]): Gdk.ContentProvider =>
    Gdk.ContentProvider.newUnion(activeDrags.map(({ drag }) => drag.getContent()));

/**
 * Runs a drag's events over the target as GTK delivers them: the drag enters the window, moves to the drop point on
 * the target, drops there and leaves the window. Returns whether a drop target took the content.
 */
const runDrop = async (
    sequence: DropSequence,
    target: Gtk.Widget,
    options: DropOptions,
    enter: () => void,
): Promise<boolean> => {
    let isAccepted = false;

    await wrapPointerEvent(
        target,
        () => {
            findControllerOwner(target, Gtk.DropTarget);
            enter();
        },
        () => {
            moveDrop(sequence, target, dropPoint(target, options));
        },
        async () => {
            isAccepted = await dropAt(sequence);
        },
        () => {
            leaveDrop(sequence);
        },
    );

    return isAccepted;
};

/** Drops content on a widget. */
const drop = async (widget: Gtk.Widget, content: DropContent, options: DropOptions = {}): Promise<void> => {
    const sequence = createDropSequence(
        dropProviderOf(content),
        Gdk.DragAction.COPY | Gdk.DragAction.MOVE | Gdk.DragAction.LINK,
    );

    await runDrop(sequence, widget, options, () => {
        enterDrop(sequence, widget, dropPoint(widget, options));
    });
};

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

        const sequence = createDropSequence(
            content === undefined ? dragContentOf(activeDrags) : dropProviderOf(content),
            offeredActionsOf(activeDrags),
        );

        isAccepted = await runDrop(sequence, target, options, () => {
            enterDrop(sequence, source);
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
    stylus,
    type DropContent,
    type DropOptions,
    type DragOffset,
    type DragOptions,
    type StylusOptions,
    type StylusSample,
};
