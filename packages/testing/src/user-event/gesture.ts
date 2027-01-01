import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, type JsValue } from "@gtkx/runtime";
import { hasSignalListener, t, toValue, wrapHandle } from "@gtkx/runtime/internal";
import type { UserEventState } from "./state.js";
import { runInAct, runStepsInAct } from "../act.js";
import { getConfig } from "../config.js";
import { scheduleNextFrame } from "../frame-sync.js";
import { delay, now } from "../timers.js";
import { ancestors, children } from "../traversal.js";
import { usageError } from "../usage-error.js";
import { getWidgetTypeName } from "../widget-getters.js";
import { createHeldSequence, isSpinStep } from "./click.js";
import { gesturesOn, queryAllControllers, queryControllerOwner, runsFor } from "./controller.js";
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
import { waitForPointer, wrapAimedEvent, wrapPointerEvent } from "./event-wrapper.js";
import {
    approachPointer,
    approachPress,
    crossingSteps,
    dropPointer,
    handOverPointer,
    holdPointer,
    hoverPointer,
    isTouchOnly,
    leavePointer,
    lendPointer,
    listensFor,
    mappedPath,
    movePointer,
    movePointerOnto,
    type Pinch,
    pointInWidget,
    type PointerOptions,
    pointerPoint,
    type PointerSequence,
    type PressOptions,
    pressPointer,
    pressTargetFor,
    releasePointer,
    restPointer,
    unhoverPointer,
} from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";
import { showTooltip } from "./tooltip.js";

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

/** Options for dragging one widget onto another: those of a drop, and the point in the source the drag begins at. */
type DragAndDropOptions = DropOptions & {
    /** Horizontal coordinate in the source, in pixels; defaults to the middle of its width. */
    startX?: number | undefined;
    /** Vertical coordinate in the source, in pixels; defaults to the middle of its height. */
    startY?: number | undefined;
};

/** A drag offset relative to the drag start point. */
type DragOffset = {
    /** Horizontal distance from the drag start point, in pixels. */
    x: number;
    /** Vertical distance from the drag start point, in pixels. */
    y: number;
};

/** Options for a swipe: whether the mouse or a finger makes it. */
type SwipeOptions = Pick<PressOptions, "pointerType">;

/** A press that is still held, which `whileHeld` receives. */
type HeldPress = {
    /**
     * Moves the held pointer or finger onto a point of a widget, or its center, where it rests until it moves again or
     * `whileHeld` ends and the press is released. Drag gestures of the pressed widget and its ancestors emit
     * `drag-update`.
     */
    moveTo: (target: Gtk.Accessible, options?: PointerOptions) => Promise<void>;
};

/** Options for a long press: whether the mouse or a finger makes it, and what runs before the release. */
type LongPressOptions = SwipeOptions & {
    /**
     * Runs after long-press gestures have emitted `pressed`, with the press still held, and the release follows once
     * the returned promise resolves or rejects. Call `moveTo` on the press it receives to drag what the long press
     * lifted. Other pointer helpers would press with a pointer of their own, so call none here.
     *
     * @example
     * ```ts
     * await userEvent.longPress(card, undefined, undefined, {
     *     pointerType: "touch",
     *     whileHeld: (press) => press.moveTo(screen.getByLabelText("Done")),
     * });
     * ```
     */
    whileHeld?: ((press: HeldPress) => unknown) | undefined;
};

/**
 * Options for a drag gesture: whether the mouse or a finger makes it, the button, the starting point, the number of
 * interpolated drag updates, or explicit intermediate offsets emitted before the final one.
 */
type DragOptions = SwipeOptions & {
    /** The pressed mouse button, such as `Gdk.BUTTON_MIDDLE`; defaults to the primary button. */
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
    /**
     * The earlier samples that share the frame of this one, oldest first, which GDK merges into one motion. Handlers
     * read them from `getBacklog()`, which leaves this sample out. The first sample of a stroke presses, so it takes
     * none.
     */
    backlog?: Omit<StylusSample, "backlog">[];
};

/** Options for a stylus stroke: the tool that draws it. */
type StylusOptions = {
    /** The kind of tool, such as `Gdk.DeviceToolType.ERASER`; defaults to a pen. */
    toolType?: Gdk.DeviceToolType;
};

type StylusAxis = Exclude<keyof StylusSample, "x" | "y" | "backlog">;
type DragRoute = { from: DragOffset; offsets: DragOffset[]; button: number };
type DragEnds = { dragged: Gtk.Accessible; destination: Gtk.Accessible };
type GestureKind = { name: string; includes: (gesture: Gtk.Gesture) => boolean };

type PointerRun = {
    kind: GestureKind;
    steps: (() => void)[];
    isHandledBy?: (target: Gtk.Widget) => boolean;
    whileHeld?: ((press: HeldPress) => unknown) | undefined;
};

const STYLUS_AXES: [StylusAxis, Gdk.AxisUse, Gdk.AxisFlags][] = [
    ["pressure", Gdk.AxisUse.PRESSURE, Gdk.AxisFlags.PRESSURE],
    ["xtilt", Gdk.AxisUse.XTILT, Gdk.AxisFlags.XTILT],
    ["ytilt", Gdk.AxisUse.YTILT, Gdk.AxisFlags.YTILT],
    ["distance", Gdk.AxisUse.DISTANCE, Gdk.AxisFlags.DISTANCE],
    ["rotation", Gdk.AxisUse.ROTATION, Gdk.AxisFlags.ROTATION],
    ["slider", Gdk.AxisUse.SLIDER, Gdk.AxisFlags.SLIDER],
    ["wheel", Gdk.AxisUse.WHEEL, Gdk.AxisFlags.WHEEL],
];

const SWIPES: GestureKind = {
    name: "GtkGestureSwipe",
    includes: (gesture) => gesture instanceof Gtk.GestureSwipe,
};

const LONG_PRESSES: GestureKind = {
    name: "GtkGestureLongPress",
    includes: (gesture) => gesture instanceof Gtk.GestureLongPress,
};

const DRAGS: GestureKind = {
    name: "GtkGestureDrag",
    includes: (gesture) =>
        gesture instanceof Gtk.GestureDrag || (gesture instanceof Gtk.GestureStylus && !gesture.getStylusOnly()),
};

const STROKES: GestureKind = {
    name: "GtkGestureStylus",
    includes: (gesture) => gesture instanceof Gtk.GestureStylus,
};

const ZOOMS: GestureKind = { name: "GtkGestureZoom", includes: (gesture) => gesture instanceof Gtk.GestureZoom };

const ROTATIONS: GestureKind = {
    name: "GtkGestureRotate",
    includes: (gesture) => gesture instanceof Gtk.GestureRotate,
};

const SWIPE_SECONDS = 0.1;
const PANED_HANDLE_TYPE_NAME = "GtkPanedHandle";
const DROP_ACTIONS = Gdk.DragAction.COPY | Gdk.DragAction.MOVE | Gdk.DragAction.LINK;
const DRAG_SOURCE_DELAY_MS = 100;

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

const unhover = async (state: UserEventState, target: Gtk.Accessible): Promise<void> => {
    const { widget, at } = await locateTarget(target);

    await wrapPointerEvent(widget, () => {
        unhoverPointer(state, widget, at);
    });
};

const isRunBy = (gesture: Gtk.Gesture, { isTouch }: PointerSequence): boolean =>
    isTouch ? hasSignalListener(gesture) : !isTouchOnly(gesture);

const requireGesture = (sequence: PointerSequence, { name, includes }: GestureKind): void => {
    const { widget, isTouch } = sequence;

    const gestures = [widget, ...ancestors(widget)].flatMap((owner) =>
        gesturesOn(owner).filter((gesture) => includes(gesture) && runsFor(gesture, owner, widget)),
    );

    if (gestures.some((gesture) => isRunBy(gesture, sequence))) {
        return;
    }

    throw usageError(
        new Error(
            !isTouch && gestures.some((gesture) => hasSignalListener(gesture))
                ? `The ${name} of the widget or its ancestors only takes touch: pass { pointerType: "touch" }`
                : `No ${name} is attached to the widget or its ancestors`,
        ),
    );
};

const moveHeldPress = async (
    sequence: PointerSequence,
    target: Gtk.Accessible,
    options?: PointerOptions,
): Promise<void> => {
    const { widget, at } = await locateTarget(target, options);

    await wrapPointerEvent(
        widget,
        () => {
            movePointerOnto(sequence, widget, at);
        },
        () => scheduleNextFrame(widget),
    );
};

const runPointerSequence = async (
    sequence: PointerSequence,
    { kind, steps, isHandledBy = () => false, whileHeld }: PointerRun,
): Promise<void> => {
    const { widget } = sequence;

    const requireHandler = (): void => {
        if (!mappedPath(pressTargetFor(widget, sequence.point)).some(isHandledBy)) {
            requireGesture(sequence, kind);
        }
    };

    const press = (): void => {
        requireHandler();
        pressPointer(sequence);
    };

    const release = [
        (): void => {
            releasePointer(sequence);
        },
        (): void => {
            restPointer(sequence);
        },
    ];

    try {
        await wrapPointerEvent(
            widget,
            ...crossingSteps(() => {
                requireHandler();
                approachPress(sequence);
            }),
            ...[press, ...steps].flatMap((step) => [step, () => scheduleNextFrame(widget)]),
            ...(whileHeld === undefined ? release : []),
        );

        if (whileHeld !== undefined) {
            try {
                await whileHeld({ moveTo: (target, options) => moveHeldPress(sequence, target, options) });
            } finally {
                await runStepsInAct(release);
            }
        }
    } finally {
        dropPointer(sequence);
    }
};

const pinch = async (
    state: UserEventState,
    target: Gtk.Accessible,
    { kind, change }: { kind: GestureKind; change: Partial<Pinch> },
    options?: PointerOptions,
): Promise<void> => {
    const { widget, at } = await locateTarget(target, options);
    const first = createHeldSequence(state, widget, { point: at, isTouch: true });
    const second = createHeldSequence(state, widget, { point: at, isTouch: true });
    first.otherFinger = second;
    second.otherFinger = first;

    const steps = [
        (): void => {
            requireGesture(first, kind);
            pressPointer(first);
        },
        (): void => {
            pressPointer(second);
        },
        (): void => {
            second.pinch = { ...second.pinch, ...change };
            movePointer(second, second.offset);
        },
    ];

    try {
        await wrapPointerEvent(
            widget,
            ...steps.flatMap((step) => [step, () => scheduleNextFrame(widget)]),
            () => {
                releasePointer(second);
                releasePointer(first);
            },
            () => {
                restPointer(second);
                restPointer(first);
            },
        );
    } finally {
        dropPointer(second);
        dropPointer(first);
    }
};

const rotate = (
    state: UserEventState,
    target: Gtk.Accessible,
    { angle, deltaAngle = angle }: { angle: number; deltaAngle?: number | undefined },
    options?: PointerOptions,
): Promise<void> => pinch(state, target, { kind: ROTATIONS, change: { angle, deltaAngle } }, options);

const zoom = (state: UserEventState, target: Gtk.Accessible, scale: number, options?: PointerOptions): Promise<void> =>
    pinch(state, target, { kind: ZOOMS, change: { scale } }, options);

const swipe = async (
    state: UserEventState,
    target: Gtk.Accessible,
    velocity: DragOffset,
    { pointerType }: SwipeOptions = {},
): Promise<void> => {
    const { widget, at } = await locateTarget(target);
    const sequence = createHeldSequence(state, widget, { point: at, velocity, isTouch: pointerType === "touch" });

    await runPointerSequence(sequence, {
        kind: SWIPES,
        steps: [
            () => {
                movePointer(sequence, { x: velocity.x * SWIPE_SECONDS, y: velocity.y * SWIPE_SECONDS });
            },
        ],
    });
};

const longPress = async (
    state: UserEventState,
    target: Gtk.Accessible,
    point: PointerOptions,
    { pointerType, whileHeld }: LongPressOptions = {},
): Promise<void> => {
    const { widget, at } = await locateTarget(target, point);
    const sequence = createHeldSequence(state, widget, { point: at, isTouch: pointerType === "touch" });

    await runPointerSequence(sequence, {
        kind: LONG_PRESSES,
        steps: [
            () => {
                holdPointer(sequence);
            },
        ],
        isHandledBy: isSpinStep,
        whileHeld,
    });
};

const resolveDragUpdates = ({ x, y }: DragOffset, options: DragOptions): DragOffset[] => {
    if (options.offsets) {
        return [...options.offsets, { x, y }];
    }

    const steps = Math.max(1, Math.floor(options.steps ?? 2));
    const updates: DragOffset[] = [];

    for (let i = 1; i <= steps; i++) {
        updates.push({ x: (x * i) / steps, y: (y * i) / steps });
    }

    return updates;
};

const restAt = (state: UserEventState, native: Gtk.Native | null, point: DragOffset): void => {
    if (native instanceof Gtk.Widget && native.contains(point.x, point.y)) {
        approachPointer(state, native, point);
    } else {
        leavePointer(state);
    }
};

const isOnHandle = (paned: Gtk.Paned, point: DragOffset): boolean =>
    [...children(paned)].some((child) => {
        const { x, y } = pointInWidget(paned, point, child);

        return getWidgetTypeName(child) === PANED_HANDLE_TYPE_NAME && child.contains(x, y);
    });

const isDraggedThrough = (widget: Gtk.Widget, point: DragOffset): boolean =>
    (widget instanceof Gtk.Label && !widget.getSelectable()) ||
    (widget instanceof Gtk.FlowBox && widget.getSelectionMode() !== Gtk.SelectionMode.MULTIPLE) ||
    (widget instanceof Gtk.Paned && !isOnHandle(widget, point));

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

const createNativeMapper = (widget: Gtk.Widget, from: DragOffset): ((offset: DragOffset) => DragOffset) => {
    const native = widget.getNative();

    return ({ x, y }) => {
        const point = { x: from.x + x, y: from.y + y };

        return native instanceof Gtk.Widget ? pointInWidget(widget, point, native) : point;
    };
};

const dragOnDisplay = async (
    state: UserEventState,
    widget: Gtk.Widget,
    { from, offsets, button }: DragRoute,
): Promise<void> => {
    const native = widget.getNative();
    const toNative = createNativeMapper(widget, from);
    const releasedAt = toNative(offsets.at(-1) ?? { x: 0, y: 0 });
    const resetPresses = createPressReset(widget, from);

    const dragWith = (dragging: DisplayDrag): Promise<void> => {
        const { pointer, display } = dragging;
        const start = toNative({ x: 0, y: 0 });

        const moveBy = ({ x, y }: DragOffset): Promise<void> =>
            moveTo(pointer, display, clampToDisplay(display, { x: dragging.at.x + x, y: dragging.at.y + y }));

        const moves = offsets.map(toNative).map(
            ({ x, y }) =>
                () =>
                    moveBy({ x: x - start.x, y: y - start.y }),
        );

        return runStepsInAct([
            async () => {
                state.hideTooltip?.();
                watchDrag(dragging, widget);
                dragging.at = await reach(pointer, getAim(widget, from));
                await setButton(pointer, display, true, button);
            },
            ...moves,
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

const drag = async (
    state: UserEventState,
    target: Gtk.Accessible,
    offset: DragOffset,
    options: DragOptions = {},
): Promise<void> => {
    const { widget, at } = await locateTarget(target, { x: options.startX, y: options.startY });
    const from = { x: at.x ?? 0, y: at.y ?? 0 };
    const offsets = resolveDragUpdates(offset, options);
    const isTouch = options.pointerType === "touch";
    const button = isTouch ? Gdk.BUTTON_PRIMARY : (options.button ?? Gdk.BUTTON_PRIMARY);
    await waitForPointer(widget);

    if (!isTouch && reachesLibraryDrag(widget, from, button) && canUseDisplayPointer(state, widget, from)) {
        await dragOnDisplay(state, widget, { from, offsets, button });

        return;
    }

    if (widget instanceof Gtk.Range) {
        throw usageError(
            new TypeError(
                "userEvent.drag moves the slider of a Gtk.Range only with the headless display's pointer, " +
                    "while no modifier or other button is held and the start point is in view; " +
                    "use userEvent.slide(range, value) or userEvent.keyboard instead",
            ),
        );
    }

    const sequence = createHeldSequence(state, widget, { button, point: from, isTouch });

    await runPointerSequence(sequence, {
        kind: DRAGS,
        steps: offsets.map((update) => () => {
            movePointer(sequence, update);
        }),
    });
};

const createStrokeTool = (samples: StylusSample[], options: StylusOptions): Gdk.DeviceTool => {
    let axes = 0;
    const reported = samples.flatMap((sample) => [...(sample.backlog ?? []), sample]);

    for (const [name, , flag] of STYLUS_AXES) {
        if (reported.some((sample) => sample[name] !== undefined)) {
            axes |= flag;
        }
    }

    return new Gdk.DeviceTool({ toolType: options.toolType ?? Gdk.DeviceToolType.PEN, axes });
};

const reportAxes = (sequence: PointerSequence, sample: StylusSample): void => {
    for (const [name, axis] of STYLUS_AXES) {
        const value = sample[name];

        if (value !== undefined) {
            sequence.axes.set(axis, value);
        }
    }
};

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

    if (first.backlog !== undefined) {
        throw usageError(new TypeError("The first sample of a stylus stroke presses, so it cannot have a backlog"));
    }

    const { widget, at } = await locateTarget(target, first);

    const sequence = createHeldSequence(state, widget, {
        point: at,
        tool: createStrokeTool(samples, options),
    });

    reportAxes(sequence, first);

    const reportEarlier = (sample: StylusSample): PointerSequence["backlog"][number] => {
        reportAxes(sequence, sample);

        return {
            point: { x: sequence.at.x + sample.x - first.x, y: sequence.at.y + sample.y - first.y },
            axes: new Map(sequence.axes),
        };
    };

    await runPointerSequence(sequence, {
        kind: STROKES,
        steps: rest.map((sample) => () => {
            sequence.backlog = (sample.backlog ?? []).map(reportEarlier);
            reportAxes(sequence, sample);
            movePointer(sequence, { x: sample.x - first.x, y: sample.y - first.y });
        }),
    });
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

const hasOwnContent = (source: Gtk.DragSource): boolean =>
    source.getContent() !== null ||
    GObject.signalHasHandlerPending(source, GObject.signalLookup("prepare", Gtk.DragSource), 0, false);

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
            new Error("The drag source provides its own content, which the drag uses; pass no content to dragAndDrop"),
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
            await wrapAimedEvent(
                widget,
                at,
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

const dragAndDrop = async (
    state: UserEventState,
    { dragged, destination }: DragEnds,
    content?: DropContent,
    { startX, startY, whileOver, ...options }: DragAndDropOptions = {},
): Promise<boolean> => {
    const { widget: source, at: from } = await locateTarget(dragged, { x: startX, y: startY });
    const { widget: target, at: to } = await locateTarget(destination, options);
    let restoreContent = (): void => undefined;

    return withDisplayDrag(source, async (dragging) => {
        const { pointer, display } = dragging;

        try {
            await wrapAimedEvent(
                source,
                from,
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
    type DragAndDropOptions,
    type DragOffset,
    type DragOptions,
    type HeldPress,
    type LongPressOptions,
    type StylusOptions,
    type StylusSample,
    type SwipeOptions,
};
