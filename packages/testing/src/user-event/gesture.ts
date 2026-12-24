import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, type JsValue } from "@gtkx/runtime";
import { t, toValue, wrapHandle } from "@gtkx/runtime/internal";
import { once } from "@gtkx/utils";
import { runInAct } from "../act.js";
import { getConfig } from "../config.js";
import { scheduleNextFrame } from "../frame-sync.js";
import { delay, now } from "../timers.js";
import { ancestors } from "../traversal.js";
import { createHeldSequence } from "./click.js";
import { type ControllerConstructor, findControllerOwner, queryAllControllers, runsFor } from "./controller.js";
import {
    type DisplayPointer,
    estimateDisplayPoint,
    closeDisplayPointer,
    moveTo,
    openDisplayPointer,
    getPointerDevice,
    reach,
    setButton,
} from "./display-pointer.js";
import { wrapPointerEvent } from "./event-wrapper.js";
import {
    approachPointer,
    approachPress,
    crossingSteps,
    emitToHandlers,
    handOverPointer,
    holdPointer,
    hoverPointer,
    leavePointer,
    movePointer,
    patchMethods,
    type PointerOptions,
    pointerPoint,
    type PointerSequence,
    pressPointer,
    releasePointer,
    restPointer,
    unhoverPointer,
} from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";
import type { UserEventState } from "./state.js";
import { showTooltip } from "./tooltip.js";
import { usageError } from "../usage-error.js";

/**
 * The content a drag offers: a `GObject.Value`, or a value GTKX converts to one, such as a string, a boxed instance
 * like a `Gdk.FileList`, or a GObject like a `Gdk.Texture` or a `Gio.File`. A number is offered as a double. A GObject
 * is offered as its class, each of its parent classes below `GObject.Object` and each interface it implements, so a
 * drop target that asks for any of these types accepts it.
 */
type DropContent = GObject.Value | Exclude<JsValue, null>;

/**
 * Options for a drop: the point in the target the content is dropped at. Handlers receive the nearest point
 * Wayland's 1/256 pixel can express, rounded again by GTK's single-precision transforms, so compare it with a
 * tolerance such as `expect.closeTo`.
 */
type DropOptions = {
    /** Horizontal coordinate in the target, in pixels; defaults to the middle of its width. */
    x?: number | undefined;
    /** Vertical coordinate in the target, in pixels; defaults to the middle of its height. */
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
    /** Horizontal coordinate the drag begins at; defaults to 0, or to the middle of an object that is not a widget. */
    startX?: number | undefined;
    /** Vertical coordinate the drag begins at; defaults to 0, or to the middle of an object that is not a widget. */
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
    /** Horizontal coordinate in the target, in pixels. */
    x: number;
    /** Vertical coordinate in the target, in pixels. */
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

/** Moves the pointer onto a point of the widget, or its center, then shows the tooltip there. */
const hover = async (state: UserEventState, target: Gtk.Accessible, options: PointerOptions = {}): Promise<void> => {
    const { widget, at } = await locateTarget(target, options);

    await wrapPointerEvent(
        widget,
        () => {
            hoverPointer(state, widget, at);
        },
        () => {
            showTooltip(state, widget, at);
        },
    );
};

/** Moves the pointer off the widget. */
const unhover = async (state: UserEventState, target: Gtk.Accessible): Promise<void> => {
    const { widget, at } = await locateTarget(target);

    await wrapPointerEvent(widget, () => {
        unhoverPointer(state, widget, at);
    });
};

/**
 * Runs `begin`, `update` with the change, then `end` on the two-finger gestures of the widget or its nearest ancestor
 * that has one, each in its own act scope. The gestures report a point of the target, or its center, as their bounding
 * box center.
 */
const touch = async <T extends TouchGesture>(
    target: Gtk.Accessible,
    type: ControllerConstructor<T>,
    change: (gesture: T) => void,
    options: PointerOptions = {},
): Promise<void> => {
    const { widget, at } = await locateTarget(target, options);
    const owner = once(() => findControllerOwner(widget, type));
    const step = (emit: (gesture: T) => void) => (): void => {
        const { widget: ownerWidget, controllers } = owner();
        const { x, y } = pointerPoint(widget, at);
        const center = toOwnerPoint(widget, ownerWidget, x, y);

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

    await wrapPointerEvent(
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
const rotate = (
    target: Gtk.Accessible,
    angle: number,
    deltaAngle: number = angle,
    options?: PointerOptions,
): Promise<void> =>
    touch(
        target,
        Gtk.GestureRotate,
        (gesture) => {
            gesture.emit("angle-changed", angle, deltaAngle);
        },
        options,
    );

/** Zooms a widget's gestures. */
const zoom = (target: Gtk.Accessible, scale: number, options?: PointerOptions): Promise<void> =>
    touch(
        target,
        Gtk.GestureZoom,
        (gesture) => {
            gesture.emit("scale-changed", scale);
        },
        options,
    );

/**
 * Presses the pointer on the widget, then runs `steps`, releases it and leaves it until the double-click time runs
 * out, once a gesture of the given type on the widget or an ancestor can receive it. GTK lays out what the handlers of
 * the press and of each step changed before the next step runs.
 */
const runPointerSequence = (
    widget: Gtk.Widget,
    type: ControllerConstructor<Gtk.GestureSingle>,
    sequence: PointerSequence,
    steps: (() => void)[],
): Promise<void> => {
    const press = (): void => {
        findControllerOwner(widget, type);
        pressPointer(sequence);
    };

    return wrapPointerEvent(
        widget,
        ...crossingSteps(() => {
            findControllerOwner(widget, type);
            approachPress(sequence);
        }),
        ...[press, ...steps].flatMap((step) => [step, () => scheduleNextFrame(widget)]),
        () => {
            releasePointer(sequence);
        },
        () => {
            restPointer(sequence);
        },
    );
};

/** Swipes a widget's gestures. */
const swipe = async (
    state: UserEventState,
    target: Gtk.Accessible,
    velocityX: number,
    velocityY: number,
): Promise<void> => {
    const { widget, at } = await locateTarget(target);
    const sequence = createHeldSequence(state, widget, {
        point: at,
        velocity: { x: velocityX, y: velocityY },
    });

    await runPointerSequence(widget, Gtk.GestureSwipe, sequence, [
        () => {
            movePointer(sequence, { x: velocityX * SWIPE_SECONDS, y: velocityY * SWIPE_SECONDS });
        },
    ]);
};

/** Long-presses a widget. */
const longPress = async (state: UserEventState, target: Gtk.Accessible, x?: number, y?: number): Promise<void> => {
    const { widget, at } = await locateTarget(target, { x, y });
    const sequence = createHeldSequence(state, widget, { point: { x: at.x ?? 0, y: at.y ?? 0 } });

    await runPointerSequence(widget, Gtk.GestureLongPress, sequence, [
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
const drag = async (
    state: UserEventState,
    target: Gtk.Accessible,
    dx: number,
    dy: number,
    options: DragOptions = {},
): Promise<void> => {
    const { widget, at } = await locateTarget(target, { x: options.startX, y: options.startY });

    if (widget instanceof Gtk.Range) {
        throw usageError(
            new TypeError(
                "userEvent.drag cannot drive a Gtk.Range's built-in slider " +
                    "(its drag reads pointer coordinates from the display); " +
                    "use userEvent.slide(range, value) or userEvent.keyboard for sliders",
            ),
        );
    }

    const sequence = createHeldSequence(state, widget, {
        button: options.button,
        point: { x: at.x ?? 0, y: at.y ?? 0 },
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
const createStrokeTool = (samples: StylusSample[], options: StylusOptions): Gdk.DeviceTool => {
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
const stylus = async (
    state: UserEventState,
    target: Gtk.Accessible,
    samples: StylusSample[],
    options: StylusOptions = {},
): Promise<void> => {
    const [first, ...rest] = samples;

    if (first === undefined) {
        throw usageError(new TypeError("A stylus stroke needs at least one sample"));
    }

    const { widget, at } = await locateTarget(target, first);
    const sequence = createHeldSequence(state, widget, {
        point: at,
        tool: createStrokeTool(samples, options),
    });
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

const getObjectTypes = (object: GObject.Object): GObject.Type[] => {
    const type = getInstanceType(object);
    const classes: GObject.Type[] = [];

    for (let current = type; current !== GObject.TYPE_OBJECT; current = GObject.typeParent(current)) {
        classes.push(current);
    }

    return [...classes, ...GObject.typeInterfaces(type)];
};

const createObjectProvider = (object: GObject.Object): Gdk.ContentProvider =>
    Gdk.ContentProvider.newUnion(
        getObjectTypes(object).map((type) => {
            const value = new GObject.Value();
            value.init(type);
            value.setObject(object);

            return Gdk.ContentProvider.newForValue(value);
        }),
    );

const createDropProvider = (content: DropContent): Gdk.ContentProvider => {
    if (content instanceof GObject.Object) {
        return createObjectProvider(content);
    }

    return Gdk.ContentProvider.newForValue(
        typeof content === "number" ? wrapHandle(toValue(t.float64, content), GObject.Value) : content,
    );
};

const DROP_ACTIONS = Gdk.DragAction.COPY | Gdk.DragAction.MOVE | Gdk.DragAction.LINK;
const POLL_MS = 1;
// Every GtkWindow carries this drop target, which takes only X11 root-window drops and no app content.
const ROOT_WINDOW_DROP = "gtk-window-rootwindow-drop";

/**
 * Rejects unless a drop target of the widget or of an ancestor runs for a drop on the widget, and a drop can reach the
 * widget: Sway closes a popover when a drag ends, before the drop.
 */
const requireDropTarget = (widget: Gtk.Widget): void => {
    if (widget.getNative() instanceof Gtk.Popover) {
        throw usageError(new Error("Cannot drop on a widget in a popover: Sway closes the popover when the drag ends"));
    }

    const hasDropTarget = [widget, ...ancestors(widget)].some((owner) =>
        [...queryAllControllers(owner, Gtk.DropTarget), ...queryAllControllers(owner, Gtk.DropTargetAsync)].some(
            (controller) => controller.getName() !== ROOT_WINDOW_DROP && runsFor(controller, owner, widget),
        ),
    );

    if (!hasDropTarget) {
        throw usageError(new Error("No drop target is attached to the widget or its ancestors"));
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

const hasOwnContent = (source: Gtk.DragSource): boolean =>
    source.getContent() !== null ||
    GObject.signalHasHandlerPending(source, GObject.signalLookup("prepare", Gtk.DragSource), 0, false);

/**
 * Offers the content from drag sources that provide none of their own, and returns what takes it back. Rejects when
 * the drag would carry no content, or the drag sources provide their own, which a drag carries instead.
 */
const offerContent = (sources: Gtk.DragSource[], content: DropContent | undefined): (() => void) => {
    const isProvided = sources.some(hasOwnContent);

    if (content === undefined && !isProvided) {
        throw usageError(new Error("The drag source did not provide content"));
    }

    if (content === undefined) {
        return () => undefined;
    }

    if (isProvided) {
        throw usageError(
            new Error(
                "The drag source provides its own content, which the drag carries; pass no content to dragAndDrop",
            ),
        );
    }

    const provider = createDropProvider(content);

    for (const source of sources) {
        source.setContent(provider);
    }

    return () => {
        for (const source of sources) {
            source.setContent(null);
        }
    };
};

type BegunDrag = { source: Gtk.DragSource; drag: Gdk.Drag };

/** How long GTK's drag sources ignore motion after the press, its `MIN_TIME_TO_DND`. */
const DRAG_SOURCE_DELAY_MS = 100;

/**
 * Holds the pressed pointer still until drag sources take a motion, which any other drag gesture would claim before
 * that, as the rubber band of a list does. Then moves it toward a point until it is just past GTK's drag threshold on
 * one axis, as GTK measures it, and back and forth by a pixel on each frame until one of the drag sources begins a
 * drag, and returns that source and its drag. Rejects when none begins within `asyncUtilTimeout`, or when none of them
 * holds the press any longer because another gesture claimed it.
 */
const beginDrag = async (
    pointer: DisplayPointer,
    sources: Gtk.DragSource[],
    display: Gdk.Display,
    from: DragOffset,
    toward: DragOffset,
): Promise<BegunDrag> => {
    const threshold = Gtk.Settings.getForDisplay(display).gtkDndDragThreshold;
    const span = Math.max(Math.abs(toward.x - from.x), Math.abs(toward.y - from.y));
    const direction = span < 1 ? { x: 1, y: 0 } : { x: (toward.x - from.x) / span, y: (toward.y - from.y) / span };
    await delay(DRAG_SOURCE_DELAY_MS);
    const deadline = now() + getConfig().asyncUtilTimeout;

    for (let step = 1; ; step++) {
        for (const source of sources) {
            const drag = source.getDrag();

            if (drag !== null) {
                return { source, drag };
            }
        }

        if (now() >= deadline || !sources.some((source) => source.isActive())) {
            throw usageError(new Error("The drag source did not begin a drag"));
        }

        const distance = threshold + 1 + (step % 2);
        await moveTo(pointer, display, { x: from.x + direction.x * distance, y: from.y + direction.y * distance });
    }
};

/**
 * Drops content on a widget: the pointer presses at the drop point on the widget's surface, a press no widget
 * receives, a drag of the content begins there and the button is released at the same point.
 */
const drop = async (
    state: UserEventState,
    target: Gtk.Accessible,
    content: DropContent,
    options: DropOptions = {},
): Promise<void> => {
    const { widget, at } = await locateTarget(target, options);
    const pointer = await openDisplayPointer();
    const display = widget.getDisplay();
    const point = pointerPoint(widget, at);
    const claim = new Gtk.GestureClick({ propagationPhase: Gtk.PropagationPhase.CAPTURE });
    claim.connect("pressed", () => {
        claim.setState(Gtk.EventSequenceState.CLAIMED);
    });
    let native: (Gtk.Native & Gtk.Widget) | null = null;
    let drag: Gdk.Drag | null = null;
    let outcome: boolean | null = null;

    try {
        await wrapPointerEvent(
            widget,
            ...crossingSteps(() => {
                requireDropTarget(widget);
                leavePointer(state);
            }),
            async () => {
                requireDropTarget(widget);
                state.hideTooltip?.();
                await reach(pointer, widget, point);
                native = widget.getNative();
                native?.addController(claim);
                await setButton(pointer, display, true);
                const surface = native?.getSurface() ?? null;
                drag =
                    surface === null
                        ? null
                        : Gdk.Drag.begin(
                              surface,
                              getPointerDevice(display),
                              createDropProvider(content),
                              DROP_ACTIONS,
                              0,
                              0,
                          );

                if (drag === null) {
                    throw usageError(new Error("The display refused to begin the drag"));
                }

                drag.connect("dnd-finished", () => {
                    outcome = true;
                });
                drag.connect("cancel", () => {
                    outcome = false;
                });
            },
        );
        await runInAct(async () => {
            await reach(pointer, widget, point);
            await setButton(pointer, display, false);
            await waitUntil(() => outcome !== null, "The drop target did not finish the drop");
        });
    } finally {
        await runInAct(async () => {
            native?.removeController(claim);
            await closeDisplayPointer(pointer, display);
            drag?.dropDone(outcome === true);
        });
    }
};

/**
 * Drags content from one widget and drops it on another, and returns whether a drop target took the drop, as GDK
 * reports when the drop finishes, rather than refusing it.
 */
const dragAndDrop = async (
    state: UserEventState,
    dragged: Gtk.Accessible,
    destination: Gtk.Accessible,
    content?: DropContent,
    options: DropOptions = {},
): Promise<boolean> => {
    const { widget: source, at: from } = await locateTarget(dragged);
    const { widget: target, at: to } = await locateTarget(destination, options);
    const pointer = await openDisplayPointer();
    const display = source.getDisplay();
    const point = pointerPoint(target, to);
    let restoreContent = (): void => undefined;
    let sources: Gtk.DragSource[] = [];
    let active: Gtk.DragSource | null = null;
    let isDropped = false;
    let pressedAt: DragOffset = { x: 0, y: 0 };

    try {
        await wrapPointerEvent(
            source,
            ...crossingSteps(() => {
                findControllerOwner(source, Gtk.DragSource);
                approachPointer(state, source, from);
            }),
            async () => {
                state.hideTooltip?.();
                sources = findControllerOwner(source, Gtk.DragSource).controllers;
                restoreContent = offerContent(sources, content);
                pressedAt = await handOverPointer(state, () => reach(pointer, source, pointerPoint(source, from)));
                await setButton(pointer, display, true);
            },
        );
        await runInAct(async () => {
            const begun = await beginDrag(pointer, sources, display, pressedAt, estimateDisplayPoint(target, point));
            active = begun.source;
            begun.drag.connect("dnd-finished", () => {
                isDropped = true;
            });
        });
        await wrapPointerEvent(target, async () => {
            requireDropTarget(target);
            await reach(pointer, target, point);
        });
        await runInAct(async () => {
            await setButton(pointer, display, false);
            await waitUntil(() => active?.getDrag() === null, "The drop target did not finish the drop");
        });

        return isDropped;
    } finally {
        restoreContent();
        await runInAct(async () => {
            await closeDisplayPointer(pointer, display);
            await waitUntil(() => active === null || active.getDrag() === null, "The drag did not end");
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
