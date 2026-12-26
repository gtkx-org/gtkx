import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, type JsValue } from "@gtkx/runtime";
import { hasSignalListener, t, toValue, wrapHandle } from "@gtkx/runtime/internal";
import { once } from "@gtkx/utils";
import { runInAct, runStepsInAct } from "../act.js";
import { getConfig } from "../config.js";
import { scheduleNextFrame } from "../frame-sync.js";
import { delay, now } from "../timers.js";
import { createHeldSequence, isSpinStep } from "./click.js";
import {
    type ControllerConstructor,
    findControllerOwner,
    queryAllControllers,
    queryControllerOwner,
    runsFor,
} from "./controller.js";
import {
    type DisplayDrag,
    dropDrag,
    followDrag,
    followBegunDrag,
    type HeldDrag,
    watchDrag,
    withDisplayDrag,
} from "./display-drag.js";
import {
    clampToDisplay,
    estimateDisplayPoint,
    getAim,
    getPointerDevice,
    moveTo,
    reach,
    setButton,
} from "./display-pointer.js";
import { canUseDisplayPointer, createPressReset } from "./display-press.js";
import { waitForPointer, wrapPointerEvent } from "./event-wrapper.js";
import {
    approachPointer,
    approachPress,
    crossingSteps,
    emitToHandlers,
    handOverPointer,
    holdPointer,
    hoverPointer,
    leavePointer,
    lendPointer,
    listensFor,
    mappedPath,
    movePointer,
    patchMethods,
    pointInWidget,
    type PointerOptions,
    pointerPoint,
    type PointerSequence,
    pressPointer,
    pressTargetFor,
    releasePointer,
    restPointer,
    unhoverPointer,
} from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";
import type { UserEventState } from "./state.js";
import { showTooltip } from "./tooltip.js";
import { children } from "../traversal.js";
import { usageError } from "../usage-error.js";
import { getWidgetTypeName } from "../widget-getters.js";

/**
 * The content a drag offers: a `GObject.Value`, or a value GTKX converts to one, such as a string, a boxed instance
 * like a `Gdk.FileList`, or a GObject like a `Gdk.Texture` or a `Gio.File`. A number is offered as a double. A GObject
 * is offered as its class, each of its parent classes below `GObject.Object` and each interface it implements, so a
 * drop target that asks for any of these types accepts it. A `Gdk.ContentProvider` is not a value but what the drag
 * offers, as from a `GtkDragSource`, so it can drop content by MIME type: a link from a web browser is
 * `Gdk.ContentProvider.newForBytes("text/uri-list", bytes)`.
 */
type DropContent = GObject.Value | Exclude<JsValue, null>;

/**
 * Options for a drop: the point in the target the content is dropped at, and what runs before the drop. Handlers
 * receive the nearest point Wayland's 1/256 pixel can express, rounded again by GTK's single-precision transforms, so
 * compare it with a tolerance such as `expect.closeTo`.
 */
type DropOptions = {
    /** Horizontal coordinate in the target, in pixels; defaults to the middle of its width. */
    x?: number | undefined;
    /** Vertical coordinate in the target, in pixels; defaults to the middle of its height. */
    y?: number | undefined;
    /**
     * Runs while the drag rests on the target, which the button is released on once the returned promise resolves. Wait
     * here for what the app does under a resting drag, such as a folder that opens, and call `moveTo` on the drag it
     * receives to drop on another widget instead, such as a row of that folder. The target then needs no drop target of
     * its own. Other pointer helpers would move the same pointer, so call none here. When it rejects, or the test ends
     * first, the drag ends without a drop.
     *
     * @example
     * ```ts
     * await userEvent.dragAndDrop(
     *     screen.getByText("Card"),
     *     screen.getByText("Archive"),
     *     undefined,
     *     {
     *         whileOver: async (drag) => {
     *             const list = await screen.findByRole(Gtk.AccessibleRole.LIST);
     *             await drag.moveTo(list);
     *         },
     *     },
     * );
     * ```
     */
    whileOver?: ((drag: HeldDrag) => unknown) | undefined;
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
const PANED_HANDLE_TYPE_NAME = "GtkPanedHandle";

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
 * out, once a gesture of the given type on the widget or an ancestor, or GTK's own handling of the widget as
 * `isHandledBy` tells, can receive it. GTK lays out what the handlers of the press and of each step changed before the
 * next step runs.
 */
const runPointerSequence = (
    widget: Gtk.Widget,
    type: ControllerConstructor<Gtk.GestureSingle>,
    sequence: PointerSequence,
    steps: (() => void)[],
    isHandledBy: (target: Gtk.Widget) => boolean = () => false,
): Promise<void> => {
    const requireGesture = (): void => {
        if (!mappedPath(pressTargetFor(widget, sequence.point)).some(isHandledBy)) {
            findControllerOwner(widget, type);
        }
    };

    const press = (): void => {
        requireGesture();
        pressPointer(sequence);
    };

    return wrapPointerEvent(
        widget,
        ...crossingSteps(() => {
            requireGesture();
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

    await runPointerSequence(
        widget,
        Gtk.GestureLongPress,
        sequence,
        [
            () => {
                holdPointer(sequence);
            },
        ],
        isSpinStep,
    );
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

/** Moves the pointer onto the point it was released at, or off the window when that is outside it. */
const restAt = (state: UserEventState, native: Gtk.Native | null, point: DragOffset): void => {
    if (native instanceof Gtk.Widget && native.contains(point.x, point.y)) {
        approachPointer(state, native, point);
    } else {
        leavePointer(state);
    }
};

/** Whether a point of a pane is on its handle, which also takes the presses just beside it. */
const isOnHandle = (paned: Gtk.Paned, point: DragOffset): boolean =>
    [...children(paned)].some((child) => {
        const { x, y } = pointInWidget(paned, point, child);

        return getWidgetTypeName(child) === PANED_HANDLE_TYPE_NAME && child.contains(x, y);
    });

/** Whether GTK's own drag gesture of the widget leaves a drag from the point alone, as GTK denies it at the press. */
const isDraggedThrough = (widget: Gtk.Widget, point: DragOffset): boolean =>
    (widget instanceof Gtk.Label && !widget.getSelectable()) ||
    (widget instanceof Gtk.FlowBox && widget.getSelectionMode() !== Gtk.SelectionMode.MULTIPLE) ||
    (widget instanceof Gtk.Paned && !isOnHandle(widget, point));

/**
 * Whether a press at the point of a widget reaches a drag gesture of a widget library that takes the drag from there,
 * such as one that selects text or moves a pane's handle. Its handlers read the event, so only a real one runs them.
 */
const reachesLibraryDrag = (widget: Gtk.Widget, from: DragOffset, button: number): boolean => {
    const target = pressTargetFor(widget, from);

    return mappedPath(target).some(
        (owner) =>
            !isDraggedThrough(owner, pointInWidget(widget, from, owner)) &&
            queryAllControllers(owner, Gtk.GestureDrag).some(
                (gesture) =>
                    !hasSignalListener(gesture) &&
                    !gesture.getTouchOnly() &&
                    listensFor(gesture, button) &&
                    runsFor(gesture, owner, target),
            ),
    );
};

/**
 * Drags a widget with the headless display's pointer, whose events the drag gestures of a widget library can read, and
 * waits for the end of a drag and drop those begin, as a drag from selected text does.
 */
const dragOnDisplay = async (
    state: UserEventState,
    widget: Gtk.Widget,
    from: DragOffset,
    button: number,
    offsets: DragOffset[],
): Promise<void> => {
    const native = widget.getNative();
    const last = offsets.at(-1) ?? { x: 0, y: 0 };
    const end = { x: from.x + last.x, y: from.y + last.y };
    const releasedAt = native instanceof Gtk.Widget ? pointInWidget(widget, end, native) : end;
    const resetPresses = createPressReset(widget, from);

    const dragWith = (dragging: DisplayDrag): Promise<void> => {
        const { pointer, display } = dragging;

        const moveBy = ({ x, y }: DragOffset): Promise<void> =>
            moveTo(pointer, display, clampToDisplay(display, { x: dragging.at.x + x, y: dragging.at.y + y }));

        return runStepsInAct([
            async () => {
                state.hideTooltip?.();
                watchDrag(dragging, widget);
                dragging.at = await reach(pointer, getAim(widget, from));
                await setButton(pointer, display, true, button);
            },
            ...offsets.map((offset) => () => moveBy(offset)),
            () => {
                followBegunDrag(dragging);

                return setButton(pointer, display, false, button);
            },
            resetPresses,
        ]);
    };

    await runStepsInAct(
        crossingSteps(() => {
            approachPointer(state, widget, from);
        }),
    );
    await lendPointer(state, () => withDisplayDrag(widget, dragWith));
    await runStepsInAct(
        crossingSteps(() => {
            restAt(state, native, releasedAt);
        }),
    );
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

    const from = { x: at.x ?? 0, y: at.y ?? 0 };
    const offsets = resolveDragUpdates(dx, dy, options);

    const button = options.button ?? Gdk.BUTTON_PRIMARY;
    await waitForPointer(widget);

    if (reachesLibraryDrag(widget, from, button) && canUseDisplayPointer(state, widget, from)) {
        await dragOnDisplay(state, widget, from, button, offsets);

        return;
    }

    const sequence = createHeldSequence(state, widget, { button, point: from });

    await runPointerSequence(
        widget,
        Gtk.GestureDrag,
        sequence,
        offsets.map((offset) => () => {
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
    if (content instanceof Gdk.ContentProvider) {
        return content;
    }

    if (content instanceof GObject.Object) {
        return createObjectProvider(content);
    }

    return Gdk.ContentProvider.newForValue(
        typeof content === "number" ? wrapHandle(toValue(t.float64, content), GObject.Value) : content,
    );
};

const DROP_ACTIONS = Gdk.DragAction.COPY | Gdk.DragAction.MOVE | Gdk.DragAction.LINK;

const hasOwnContent = (source: Gtk.DragSource): boolean =>
    source.getContent() !== null ||
    GObject.signalHasHandlerPending(source, GObject.signalLookup("prepare", Gtk.DragSource), 0, false);

/**
 * Offers the content from drag sources that provide none of their own, and returns what takes it back. Rejects when
 * the drag sources would carry no content, when they provide their own, which a drag carries instead, or when content
 * is given for a widget that has none.
 */
const offerContent = (sources: Gtk.DragSource[], content: DropContent | undefined): (() => void) => {
    const isProvided = sources.some(hasOwnContent);

    if (content === undefined) {
        if (sources.length > 0 && !isProvided) {
            throw usageError(new Error("The drag source did not provide content"));
        }

        return () => undefined;
    }

    if (sources.length === 0) {
        throw usageError(new Error("No drag source is attached to the widget or its ancestors to offer the content"));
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

/** How long GTK's drag sources ignore motion after the press, its `MIN_TIME_TO_DND`. */
const DRAG_SOURCE_DELAY_MS = 100;

/**
 * Holds the pressed pointer still until drag sources take a motion, which any other drag gesture would claim before
 * that, as the rubber band of a list does. Then moves it toward a point until it is just past GTK's drag threshold on
 * one axis, as GTK measures it, and back and forth by a pixel on each frame until one of the drag sources begins a
 * drag, or none of them holds the press because another gesture claimed it, such as that of a tab, which begins a drag
 * further on the way. Gives up after `asyncUtilTimeout`.
 */
const beginDrag = async (dragging: DisplayDrag, toward: DragOffset): Promise<void> => {
    const { pointer, display, dragSources, at: from } = dragging;
    const threshold = Gtk.Settings.getForDisplay(display).gtkDndDragThreshold;
    const span = Math.max(Math.abs(toward.x - from.x), Math.abs(toward.y - from.y));
    const direction = span < 1 ? { x: 1, y: 0 } : { x: (toward.x - from.x) / span, y: (toward.y - from.y) / span };
    let distance = threshold + 2;
    await delay(DRAG_SOURCE_DELAY_MS);
    const deadline = now() + getConfig().asyncUtilTimeout;

    do {
        dragging.at = { x: from.x + direction.x * distance, y: from.y + direction.y * distance };
        await moveTo(pointer, display, dragging.at);
        distance = distance === threshold + 2 ? threshold + 1 : threshold + 2;
    } while (!followBegunDrag(dragging) && dragSources.some((source) => source.isActive()) && now() < deadline);
};

/**
 * Drops content on a widget: the pointer presses at the drop point on the widget's surface, a press no widget
 * receives, a drag of the content begins there and the button is released at the same point, or where `whileOver`
 * moved the drag.
 */
const drop = async (
    state: UserEventState,
    target: Gtk.Accessible,
    content: DropContent,
    { whileOver, ...options }: DropOptions = {},
): Promise<void> => {
    const { widget, at } = await locateTarget(target, options);
    const claim = new Gtk.GestureClick({ propagationPhase: Gtk.PropagationPhase.CAPTURE });
    claim.connect("pressed", () => {
        claim.setState(Gtk.EventSequenceState.CLAIMED);
    });

    const press = async (dragging: DisplayDrag): Promise<void> => {
        const { pointer, display } = dragging;
        state.hideTooltip?.();
        await reach(pointer, getAim(widget, pointerPoint(widget, at)));
        const native = widget.getNative();
        native?.addController(claim);
        await setButton(pointer, display, true);
        const surface = native?.getSurface() ?? null;
        const drag =
            surface === null
                ? null
                : Gdk.Drag.begin(surface, getPointerDevice(display), createDropProvider(content), DROP_ACTIONS, 0, 0);

        if (drag === null) {
            throw usageError(new Error("The display refused to begin the drag"));
        }

        followDrag(dragging, drag);
        drag.connect("dnd-finished", () => {
            drag.dropDone(true);
        });
        drag.connect("cancel", () => {
            drag.dropDone(false);
        });
    };

    await withDisplayDrag(widget, async (dragging) => {
        try {
            await wrapPointerEvent(
                widget,
                ...crossingSteps(() => {
                    leavePointer(state);
                }),
                () => press(dragging),
            );
            await dropDrag(dragging, widget, at, whileOver);
        } finally {
            claim.getWidget()?.removeController(claim);
        }
    });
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
    { whileOver, ...options }: DropOptions = {},
): Promise<boolean> => {
    const { widget: source, at: from } = await locateTarget(dragged);
    const { widget: target, at: to } = await locateTarget(destination, options);
    let restoreContent = (): void => undefined;

    return withDisplayDrag(source, async (dragging) => {
        const { pointer, display } = dragging;

        try {
            await wrapPointerEvent(
                source,
                ...crossingSteps(() => {
                    approachPointer(state, source, from);
                }),
                async () => {
                    state.hideTooltip?.();
                    dragging.dragSources = queryControllerOwner(source, Gtk.DragSource)?.controllers ?? [];
                    restoreContent = offerContent(dragging.dragSources, content);
                    watchDrag(dragging, source);
                    dragging.at = await handOverPointer(state, () =>
                        reach(pointer, getAim(source, pointerPoint(source, from))),
                    );
                    await setButton(pointer, display, true);
                },
            );
            await runInAct(() => beginDrag(dragging, estimateDisplayPoint(target, pointerPoint(target, to))));

            return await dropDrag(dragging, target, to, whileOver);
        } finally {
            restoreContent();
        }
    });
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
