import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { emitSignalByName, hasSignalListener } from "@gtkx/runtime/internal";
import { ancestors } from "../traversal.js";
import { controllersOn, queryAllControllers, receivesEventsFor, runsFor } from "./controller.js";
import type { UserEventState } from "./state.js";

type Point = { x: number; y: number };

/** Options for a pointer helper: the point in the widget the pointer goes to. */
type PointerOptions = {
    /** Horizontal coordinate in the widget, in pixels; defaults to the middle of its width. */
    x?: number | undefined;
    /** Vertical coordinate in the widget, in pixels; defaults to the middle of its height. */
    y?: number | undefined;
};

/** The point in the widget that pointer options give, each coordinate defaulting to the widget's middle. */
const pointerPoint = (widget: Gtk.Widget, options: PointerOptions): Point => ({
    x: options.x ?? widget.getWidth() / 2,
    y: options.y ?? widget.getHeight() / 2,
});

type SequenceEvent = "press" | "motion" | "release";
type GestureSignal = "begin" | "update" | "end" | "cancel" | "sequence-state-changed";

/** A gesture class a single pointer drives. */
type PointerGesture = Gtk.GestureClick | Gtk.GestureDrag | Gtk.GestureLongPress | Gtk.GestureStylus | Gtk.GestureSwipe;

/**
 * The `pressed` and `released` handlers of a click gesture GTK added to one of its own widgets, run in place of the
 * gesture's signals. They call `setState` where GTK's handlers call `gtk_gesture_set_state`, which GTK applies only
 * to a gesture that holds a real event.
 */
type NativeGesture = {
    gesture: Gtk.GestureClick;
    pressed: (nPress: number, x: number, y: number) => void;
    released: (nPress: number, x: number, y: number) => void;
};

/**
 * What GTK keeps for a gesture during a press: its point, the state of the sequence, whether it is recognized and, for
 * a click gesture, the presses it counted since it last stopped.
 */
type TrackedGesture = {
    gesture: PointerGesture;
    owner: Gtk.Widget;
    native: NativeGesture | null;
    nPress: number;
    state: Gtk.EventSequenceState;
    hasPoint: boolean;
    isRecognized: boolean;
    isCounting: boolean;
    isTimerPending: boolean;
    start: Point;
    last: Point;
};

/**
 * GTK's own response to a primary click at a widget of the propagation path, as `@gtkx/testing` models it: the click
 * gestures GTK added to the widget, which the press and the release reach in their phase as they reach an app's, the
 * widget where the press stops, and the outcome GTK gives the completed click.
 */
type NativeStop = {
    widget: Gtk.Widget;
    gestures: NativeGesture[];
    claimsAt: Gtk.Widget | null;
    isHandling: boolean;
    applyOutcome: (nPress: number, modifiers: Gdk.ModifierType) => void;
};

/** Options for a pointer sequence. */
type PointerSequenceOptions = {
    /** The pressed button; defaults to the primary button. */
    button?: number | undefined;
    /** The held modifiers; defaults to none. */
    modifiers?: Gdk.ModifierType | undefined;
    /** The press point in the widget's coordinates; each coordinate defaults to the widget's middle. */
    point?: PointerOptions | undefined;
    /** The velocity swipe gestures report at the release; defaults to none. */
    velocity?: Point | undefined;
    /** GTK's own responses to a press on the picked target, found when it happens. */
    stopsFor?: ((target: Gtk.Widget) => NativeStop[]) | undefined;
    /** The tablet tool that presses, as a stylus does; defaults to none, a mouse. */
    tool?: Gdk.DeviceTool | undefined;
};

/**
 * A pointer pressed on a widget. The press lands on the target GTK picks at its point: the deepest widget there that
 * can be targeted, when it is inside the widget. Each press, motion and release reaches the gestures GTK runs on the
 * target and its ancestors: capture-phase gestures from the window down, then target-phase and bubble-phase gestures
 * up to the window, stopping after a widget whose gesture claimed the sequence. Pressing again presses the same point
 * once more, as in a double click. A tablet tool's events carry the values of its axes, indexed by `Gdk.AxisUse`.
 * While GTK handles one of the events, `eventState` is the state GDK gives it; while GTK's timers fire, it is none.
 */
type PointerSequence = {
    widget: Gtk.Widget;
    target: Gtk.Widget;
    button: number;
    modifiers: Gdk.ModifierType;
    eventState: Gdk.ModifierType;
    point: PointerOptions | undefined;
    velocity: Point;
    stopsFor: (target: Gtk.Widget) => NativeStop[];
    tool: Gdk.DeviceTool | null;
    axes: Map<Gdk.AxisUse, number>;
    nPress: number;
    counted: Map<Gtk.Gesture, number>;
    at: Point;
    offset: Point;
    stops: NativeStop[];
    pressed: Set<NativeStop>;
    released: Set<NativeStop>;
    tracked: Map<Gtk.Gesture, TrackedGesture>;
    restores: (() => void)[];
};

const PHASE_ORDER = [Gtk.PropagationPhase.CAPTURE, Gtk.PropagationPhase.TARGET, Gtk.PropagationPhase.BUBBLE];

/** The mapped widgets an event on the target travels through: the target, then its ancestors. */
const mappedPath = (target: Gtk.Widget): Gtk.Widget[] =>
    [target, ...ancestors(target)].filter((widget) => widget.getMapped());

const createPointerSequence = (widget: Gtk.Widget, options: PointerSequenceOptions = {}): PointerSequence => ({
    widget,
    target: widget,
    button: options.button ?? Gdk.BUTTON_PRIMARY,
    modifiers: options.modifiers ?? 0,
    eventState: 0,
    point: options.point,
    velocity: options.velocity ?? { x: 0, y: 0 },
    stopsFor: options.stopsFor ?? (() => []),
    tool: options.tool ?? null,
    axes: new Map(),
    nPress: 0,
    counted: new Map(),
    at: { x: 0, y: 0 },
    offset: { x: 0, y: 0 },
    stops: [],
    pressed: new Set(),
    released: new Set(),
    tracked: new Map(),
    restores: [],
});

/** Replaces methods on an instance until the returned function restores them. */
const patchMethods = <T extends object>(instance: T, methods: Partial<T>): (() => void) => {
    const saved = Object.keys(methods).map((key) => ({
        key,
        descriptor: Object.getOwnPropertyDescriptor(instance, key),
    }));
    Object.assign(instance, methods);

    return () => {
        for (const { key, descriptor } of saved) {
            if (descriptor === undefined) {
                Reflect.deleteProperty(instance, key);
            } else {
                Object.defineProperty(instance, key, descriptor);
            }
        }
    };
};

/** Runs a controller's handling of an event while its `getCurrentEventState()` reports the event's state, as in GTK. */
const runWithEventState = <T>(controller: Gtk.EventController, state: Gdk.ModifierType, handle: () => T): T => {
    const restore = patchMethods<Gtk.EventController>(controller, { getCurrentEventState: () => state });

    try {
        return handle();
    } finally {
        restore();
    }
};

/** The mask GDK's Wayland backend adds to the state of a pointer's events while a button is held, by button. */
const BUTTON_MASKS: Record<number, Gdk.ModifierType> = {
    [Gdk.BUTTON_PRIMARY]: Gdk.ModifierType.BUTTON1_MASK,
    [Gdk.BUTTON_MIDDLE]: Gdk.ModifierType.BUTTON2_MASK,
    [Gdk.BUTTON_SECONDARY]: Gdk.ModifierType.BUTTON3_MASK,
    8: Gdk.ModifierType.BUTTON4_MASK,
    9: Gdk.ModifierType.BUTTON5_MASK,
};

/**
 * The state GDK gives an event of the sequence: the held modifiers, and in a motion or a release the mask of the
 * pressed button, which a press does not carry yet.
 */
const eventStateFor = ({ modifiers, button }: PointerSequence, event: SequenceEvent): Gdk.ModifierType =>
    event === "press" ? modifiers : modifiers | (BUTTON_MASKS[button] ?? 0);

/** Emits a `GtkGesture` signal to its handlers alone: its class handler would read input GTK never received. */
const emitToHandlers = (gesture: Gtk.Gesture, signal: GestureSignal, ...args: unknown[]): void => {
    const stopper = gesture.connect(signal, () => {
        GObject.signalStopEmissionByName(gesture, signal);
    });

    try {
        emitSignalByName(gesture, signal, [null, ...args]);
    } finally {
        gesture.disconnect(stopper);
    }
};

const getNativeWidget = (widget: Gtk.Widget): (Gtk.Native & Gtk.Widget) | null => {
    const native = widget.getNative();

    return native instanceof Gtk.Widget ? native : null;
};

const isPointerGesture = (controller: Gtk.EventController): controller is PointerGesture =>
    controller instanceof Gtk.GestureClick ||
    controller instanceof Gtk.GestureDrag ||
    controller instanceof Gtk.GestureLongPress ||
    controller instanceof Gtk.GestureStylus ||
    controller instanceof Gtk.GestureSwipe;

const isAppPointerGesture = (
    gesture: Gtk.GestureSingle,
    widget: Gtk.Widget,
    target: Gtk.Widget,
): gesture is PointerGesture =>
    isPointerGesture(gesture) &&
    hasSignalListener(gesture) &&
    !gesture.getTouchOnly() &&
    runsFor(gesture, widget, target);

/**
 * The click, drag, long-press, stylus and swipe gestures an app added to `widget` that GTK runs for a mouse on
 * `target`.
 */
const pointerGesturesFor = (widget: Gtk.Widget, target: Gtk.Widget): PointerGesture[] =>
    queryAllControllers(widget, Gtk.GestureSingle).filter((gesture) => isAppPointerGesture(gesture, widget, target));

const findNativeGesture = (sequence: PointerSequence, gesture: Gtk.GestureSingle): NativeGesture | null =>
    sequence.stops.flatMap((stop) => stop.gestures).find((native) => native.gesture === gesture) ?? null;

/**
 * Whether a pointer drives a controller of a widget as a gesture: one an app added, or one of GTK's own that a native
 * stop on the path models.
 */
const isDrivenGesture = (
    sequence: PointerSequence,
    controller: Gtk.EventController,
    widget: Gtk.Widget,
): controller is PointerGesture =>
    controller instanceof Gtk.GestureSingle &&
    (isAppPointerGesture(controller, widget, sequence.target) || findNativeGesture(sequence, controller) !== null);

const trackedOn = (sequence: PointerSequence, widget: Gtk.Widget): TrackedGesture[] =>
    queryAllControllers(widget, Gtk.GestureSingle).flatMap((gesture) => sequence.tracked.get(gesture) ?? []);

const handlesSequence = (tracked: TrackedGesture): boolean =>
    tracked.hasPoint && tracked.state !== Gtk.EventSequenceState.DENIED;

const isPhaseBefore = (controller: Gtk.EventController, emitter: Gtk.EventController): boolean =>
    PHASE_ORDER.indexOf(controller.getPropagationPhase()) < PHASE_ORDER.indexOf(emitter.getPropagationPhase());

const travel = ({ start, last }: TrackedGesture): number =>
    Math.max(Math.abs(last.x - start.x), Math.abs(last.y - start.y));

const dragThreshold = ({ owner }: TrackedGesture): number => owner.getSettings().gtkDndDragThreshold;

const stopCounting = (tracked: TrackedGesture): void => {
    if (tracked.isCounting && tracked.gesture instanceof Gtk.GestureClick) {
        tracked.isCounting = false;
        tracked.gesture.emit("stopped");
    }
};

const cancelTimer = (tracked: TrackedGesture): void => {
    if (tracked.isTimerPending && tracked.gesture instanceof Gtk.GestureLongPress) {
        tracked.isTimerPending = false;
        tracked.gesture.emit("cancelled");
    }
};

/**
 * Emits a click gesture's `pressed` or `released`, or runs the handler of GTK's own gesture for it, which counts as the
 * press or the release reaching the native stop of that gesture.
 */
const emitClick = (
    sequence: PointerSequence,
    tracked: TrackedGesture,
    gesture: Gtk.GestureClick,
    signal: "pressed" | "released",
): void => {
    const { native, nPress, last } = tracked;

    if (native === null) {
        gesture.emit(signal, nPress, last.x, last.y);

        return;
    }

    native[signal](nPress, last.x, last.y);
    const reached = signal === "pressed" ? sequence.pressed : sequence.released;

    for (const stop of sequence.stops.filter((candidate) => candidate.gestures.includes(native))) {
        reached.add(stop);
    }
};

const beginGesture = (sequence: PointerSequence, tracked: TrackedGesture): void => {
    const { gesture, last } = tracked;
    tracked.isRecognized = true;
    emitToHandlers(gesture, "begin");

    if (gesture instanceof Gtk.GestureClick && handlesSequence(tracked)) {
        emitClick(sequence, tracked, gesture, "pressed");
        tracked.isCounting = true;
    } else if (gesture instanceof Gtk.GestureDrag) {
        gesture.emit("drag-begin", last.x, last.y);
    } else if (gesture instanceof Gtk.GestureLongPress) {
        tracked.isTimerPending = true;
    }
};

const updateGesture = (tracked: TrackedGesture): void => {
    const { gesture, start, last } = tracked;
    emitToHandlers(gesture, "update");

    if (gesture instanceof Gtk.GestureClick && travel(tracked) >= dragThreshold(tracked)) {
        stopCounting(tracked);
    } else if (gesture instanceof Gtk.GestureDrag) {
        gesture.emit("drag-update", last.x - start.x, last.y - start.y);
    } else if (gesture instanceof Gtk.GestureLongPress && travel(tracked) > dragThreshold(tracked)) {
        cancelTimer(tracked);
    }
};

const endGesture = (sequence: PointerSequence, tracked: TrackedGesture): void => {
    const { gesture, start, last } = tracked;
    tracked.isRecognized = false;
    emitToHandlers(gesture, "end");

    if (gesture instanceof Gtk.GestureClick && handlesSequence(tracked)) {
        emitClick(sequence, tracked, gesture, "released");
    } else if (gesture instanceof Gtk.GestureDrag) {
        gesture.emit("drag-end", last.x - start.x, last.y - start.y);
    } else if (gesture instanceof Gtk.GestureSwipe && tracked.state !== Gtk.EventSequenceState.DENIED) {
        gesture.emit("swipe", sequence.velocity.x, sequence.velocity.y);
    }

    cancelTimer(tracked);
};

const cancelGesture = (sequence: PointerSequence, tracked: TrackedGesture): void => {
    if (!tracked.hasPoint) {
        return;
    }

    emitToHandlers(tracked.gesture, "cancel");
    stopCounting(tracked);
    cancelTimer(tracked);
    tracked.hasPoint = false;

    if (tracked.isRecognized) {
        endGesture(sequence, tracked);
    }
};

/**
 * Applies GTK's rule for a gesture setting the sequence's state: its group takes the state. A claim also denies the
 * widget's other gestures that run in an earlier phase and cancels the rest, then denies or cancels the gestures of
 * the other widgets on the path, depending on whether GTK ran them before the claiming gesture.
 */
const propagateState = (sequence: PointerSequence, emitter: TrackedGesture, state: Gtk.EventSequenceState): void => {
    const group = emitter.gesture.getGroup();
    const isClaim = state === Gtk.EventSequenceState.CLAIMED;

    for (const tracked of trackedOn(sequence, emitter.owner)) {
        if (tracked === emitter) {
            continue;
        }

        if (group.includes(tracked.gesture)) {
            setSequenceState(sequence, tracked, state);
        } else if (isClaim && isPhaseBefore(tracked.gesture, emitter.gesture)) {
            setSequenceState(sequence, tracked, Gtk.EventSequenceState.DENIED);
        } else if (isClaim) {
            cancelGesture(sequence, tracked);
        }
    }

    if (!isClaim) {
        return;
    }

    const isCapture = emitter.gesture.getPropagationPhase() === Gtk.PropagationPhase.CAPTURE;
    let isBelow = true;

    for (const widget of [sequence.target, ...ancestors(sequence.target)]) {
        isBelow &&= widget !== emitter.owner;

        for (const tracked of widget === emitter.owner ? [] : trackedOn(sequence, widget)) {
            if (isBelow ? isCapture : !isPhaseBefore(tracked.gesture, emitter.gesture)) {
                cancelGesture(sequence, tracked);
            } else {
                setSequenceState(sequence, tracked, Gtk.EventSequenceState.DENIED);
            }
        }
    }
};

function setSequenceState(sequence: PointerSequence, tracked: TrackedGesture, state: Gtk.EventSequenceState): boolean {
    if (
        !tracked.hasPoint ||
        tracked.state === state ||
        tracked.state === Gtk.EventSequenceState.DENIED ||
        state === Gtk.EventSequenceState.NONE
    ) {
        return false;
    }

    tracked.state = state;
    propagateState(sequence, tracked, state);
    emitToHandlers(tracked.gesture, "sequence-state-changed", state);

    if (state === Gtk.EventSequenceState.DENIED) {
        cancelTimer(tracked);

        if (tracked.isRecognized) {
            endGesture(sequence, tracked);
        }
    }

    return true;
}

const pointWhileHandled = (tracked: TrackedGesture, x: number, y: number): [boolean, number, number] =>
    handlesSequence(tracked) ? [true, x, y] : [false, 0, 0];

const patchGesture = (sequence: PointerSequence, tracked: TrackedGesture): void => {
    const { gesture, start } = tracked;

    sequence.restores.push(
        patchMethods<Gtk.GestureSingle>(gesture, {
            setState: (state) => setSequenceState(sequence, tracked, state),
            getCurrentButton: () => (tracked.hasPoint ? sequence.button : 0),
            getCurrentEventState: () => sequence.eventState,
        }),
    );

    if (gesture instanceof Gtk.GestureDrag) {
        sequence.restores.push(
            patchMethods(gesture, {
                getStartPoint: () => pointWhileHandled(tracked, start.x, start.y),
                getOffset: () => pointWhileHandled(tracked, tracked.last.x - start.x, tracked.last.y - start.y),
            }),
        );
    }
};

const listensFor = (gesture: PointerGesture, button: number): boolean => {
    const listened = gesture.getButton();

    return listened === 0 || listened === button;
};

const getGroupState = (sequence: PointerSequence, gesture: Gtk.Gesture): Gtk.EventSequenceState =>
    gesture
        .getGroup()
        .flatMap((member) => sequence.tracked.get(member) ?? [])
        .find((tracked) => tracked.hasPoint && tracked.state !== Gtk.EventSequenceState.NONE)?.state ??
    Gtk.EventSequenceState.NONE;

const pressGesture = (sequence: PointerSequence, gesture: PointerGesture, owner: Gtk.Widget, point: Point): boolean => {
    if (!listensFor(gesture, sequence.button)) {
        return false;
    }

    const tracked: TrackedGesture = {
        gesture,
        owner,
        native: findNativeGesture(sequence, gesture),
        nPress: (sequence.counted.get(gesture) ?? 0) + 1,
        state: Gtk.EventSequenceState.NONE,
        hasPoint: true,
        isRecognized: false,
        isCounting: false,
        isTimerPending: false,
        start: point,
        last: point,
    };
    const state = getGroupState(sequence, gesture);
    sequence.tracked.set(gesture, tracked);
    patchGesture(sequence, tracked);
    setSequenceState(sequence, tracked, state);

    if (tracked.state !== Gtk.EventSequenceState.DENIED) {
        beginGesture(sequence, tracked);
    }

    return tracked.state === Gtk.EventSequenceState.CLAIMED && tracked.isRecognized;
};

/** Runs a gesture's handling of an event as GTK does, and returns whether the gesture consumed it. */
const handleEvent = (
    sequence: PointerSequence,
    gesture: PointerGesture,
    owner: Gtk.Widget,
    event: SequenceEvent,
    point: Point,
): boolean => {
    if (event === "press") {
        return pressGesture(sequence, gesture, owner, point);
    }

    const tracked = sequence.tracked.get(gesture);

    if (tracked?.hasPoint !== true) {
        return false;
    }

    const wasRecognized = tracked.isRecognized;
    tracked.last = point;

    if (wasRecognized && event === "motion") {
        updateGesture(tracked);
    } else if (wasRecognized) {
        endGesture(sequence, tracked);
    }

    const isClaimed = tracked.state === Gtk.EventSequenceState.CLAIMED;

    if (event === "motion") {
        return isClaimed && tracked.isRecognized;
    }

    tracked.hasPoint = false;

    return isClaimed && wasRecognized;
};

/** The signal a stylus gesture emits for an event: a motion is `motion` while the primary button is held. */
const stylusSignalFor = (sequence: PointerSequence, event: SequenceEvent): "down" | "motion" | "proximity" | "up" => {
    if (event === "press") {
        return "down";
    }

    if (event === "release") {
        return "up";
    }

    return sequence.button === Gdk.BUTTON_PRIMARY ? "motion" : "proximity";
};

/** The tablet tool of a pointer and the values of its axes, indexed by `Gdk.AxisUse`; a mouse has no tool. */
type PointerTool = Pick<PointerSequence, "tool" | "axes">;

const MOUSE: PointerTool = { tool: null, axes: new Map() };

/**
 * Reads an axis of the current event as `gdk_event_get_axis` does: X and Y are the pointer's position in its window's
 * surface, and a tablet tool reports every other axis, while a mouse reports none of them.
 */
const readAxis = ({ tool, axes }: PointerTool, surfacePoint: () => Point, axis: Gdk.AxisUse): [boolean, number] => {
    if (axis === Gdk.AxisUse.X || axis === Gdk.AxisUse.Y) {
        const { x, y } = surfacePoint();

        return [true, axis === Gdk.AxisUse.X ? x : y];
    }

    return tool === null ? [false, 0] : [true, axes.get(axis) ?? 0];
};

/**
 * Runs a stylus gesture's handling of an event while its getters read the event of the pointer at a point of its
 * window's surface, as GTK's read the current event. Each motion event is a sample of its own, so the gesture reports
 * no backlog.
 */
const handleStylus = <T>(
    gesture: Gtk.GestureStylus,
    pointer: PointerTool,
    surfacePoint: () => Point,
    handle: () => T,
): T => {
    const restore = patchMethods<Gtk.GestureStylus>(gesture, {
        getAxis: (axis) => readAxis(pointer, surfacePoint, axis),
        getBacklog: () => [false, []],
        getDeviceTool: () => pointer.tool,
    });

    try {
        return handle();
    } finally {
        restore();
    }
};

/**
 * Runs a stylus gesture's handling of an event as GTK does: its gesture handling, then its signal for the event, which
 * consumes the event, unless the gesture is for styluses only and a mouse presses.
 */
const handleStylusEvent = (
    sequence: PointerSequence,
    gesture: Gtk.GestureStylus,
    owner: Gtk.Widget,
    event: SequenceEvent,
    point: Point,
    surfacePoint: () => Point,
): boolean =>
    handleStylus(gesture, sequence, surfacePoint, () => {
        handleEvent(sequence, gesture, owner, event, point);

        if (gesture.getStylusOnly() && sequence.tool === null) {
            return false;
        }

        gesture.emit(stylusSignalFor(sequence, event), point.x, point.y);

        return true;
    });

/** A point in a native widget's coordinates, in its surface's, as GTK reports the position of an event. */
const toSurfacePoint = (native: Gtk.Native & Gtk.Widget, { x, y }: Point): Point => {
    const [offsetX, offsetY] = native.getSurfaceTransform();

    return { x: x + offsetX, y: y + offsetY };
};

const visitStops = (sequence: PointerSequence, widget: Gtk.Widget, event: SequenceEvent): boolean => {
    const isPress = event === "press";
    const reached = isPress ? sequence.pressed : sequence.released;
    const visited = sequence.stops.filter(
        (stop) => stop.widget === widget && event !== "motion" && (isPress || sequence.pressed.has(stop)),
    );

    for (const stop of visited) {
        reached.add(stop);
    }

    return sequence.stops.some((stop) => stop.claimsAt === widget);
};

/**
 * Delivers an event along GTK's propagation path for the target: capture, target, then bubble phase. The press grabs
 * the pointer for the target, so each motion goes along that path wherever the pointer is, and reaches the motion
 * controllers there as well as the gestures, in the order GTK runs each widget's controllers.
 */
const deliver = (sequence: PointerSequence, event: SequenceEvent): void => {
    const native = getNativeWidget(sequence.target);

    if (native === null) {
        return;
    }

    sequence.eventState = eventStateFor(sequence, event);
    const path = mappedPath(sequence.target);
    const pointIn = (widget: Gtk.Widget): Point =>
        pointInWidget(
            sequence.widget,
            { x: sequence.at.x + sequence.offset.x, y: sequence.at.y + sequence.offset.y },
            widget,
        );
    const surfacePoint = (): Point => toSurfacePoint(native, pointIn(native));
    const handle = (gesture: PointerGesture, widget: Gtk.Widget): boolean =>
        gesture instanceof Gtk.GestureStylus
            ? handleStylusEvent(sequence, gesture, widget, event, pointIn(widget), surfacePoint)
            : handleEvent(sequence, gesture, widget, event, pointIn(widget));

    const visit = (widget: Gtk.Widget, phase: Gtk.PropagationPhase): boolean => {
        let isConsumed = false;

        for (const controller of controllersOn(widget)) {
            if (controller.getPropagationPhase() !== phase) {
                continue;
            }

            if (isDrivenGesture(sequence, controller, widget)) {
                isConsumed = handle(controller, widget) || isConsumed;
            } else if (
                event === "motion" &&
                controller instanceof Gtk.EventControllerMotion &&
                receivesEventsFor(widget, controller.getPropagationLimit(), sequence.target)
            ) {
                const { x, y } = pointIn(widget);
                runWithEventState(controller, sequence.eventState, () => controller.emit("motion", x, y));
            }
        }

        return isConsumed;
    };

    if (path.toReversed().some((widget) => visit(widget, Gtk.PropagationPhase.CAPTURE))) {
        return;
    }

    path.some(
        (widget) =>
            (widget === sequence.target && visit(widget, Gtk.PropagationPhase.TARGET)) ||
            visit(widget, Gtk.PropagationPhase.BUBBLE) ||
            visitStops(sequence, widget, event),
    );
};

const runStep = (sequence: PointerSequence, body: () => void): void => {
    try {
        for (const tracked of sequence.tracked.values()) {
            patchGesture(sequence, tracked);
        }

        body();
    } finally {
        sequence.eventState = 0;

        for (const restore of sequence.restores.splice(0).toReversed()) {
            restore();
        }
    }
};

type PressLocation = { widget: Gtk.Widget; point: Point; native: Gtk.Native & Gtk.Widget; target: Gtk.Widget };

/**
 * Where a press at a point of the widget, or at its center, lands: the widget and the point in it, the widget's native,
 * and the target GTK picks there, the deepest widget that can be targeted, when it is inside the widget.
 */
const locatePress = (widget: Gtk.Widget, at: PointerOptions = {}): PressLocation | null => {
    const native = getNativeWidget(widget);

    if (native === null) {
        return null;
    }

    const point = pointerPoint(widget, at);
    const [, origin] = widget.computePoint(native, new Graphene.Point(point));
    const picked = native.pick(origin.x, origin.y, Gtk.PickFlags.DEFAULT);
    const isInside = picked !== null && (picked === widget || picked.isAncestor(widget));

    return { widget, point, native, target: isInside ? picked : widget };
};

/** The widget a press at a point of the widget, or at its center, lands on. */
const pressTargetFor = (widget: Gtk.Widget, at?: PointerOptions): Gtk.Widget =>
    locatePress(widget, at)?.target ?? widget;

/**
 * A point given in a widget's coordinates, in the receiver's: as given when the receiver is that widget, so the
 * single-precision conversion through the native's coordinates never rounds it, and converted otherwise.
 */
const pointInWidget = (widget: Gtk.Widget, point: Point, receiver: Gtk.Widget): Point => {
    if (receiver === widget) {
        return point;
    }

    const [, converted] = widget.computePoint(receiver, new Graphene.Point(point));

    return { x: converted.x, y: converted.y };
};

/** The motion controllers GTK runs on the widget for pointer events on `target`. */
const motionControllersFor = (widget: Gtk.Widget, target: Gtk.Widget): Gtk.EventControllerMotion[] =>
    queryAllControllers(widget, Gtk.EventControllerMotion).filter((controller) => runsFor(controller, widget, target));

type PointerFocus = { isPointer: boolean; point: Point };

/** The motion controllers of the widget that GTK lets a crossing between the targets reach. */
const crossedControllersFor = (owner: Gtk.Widget, targets: (Gtk.Widget | undefined)[]): Gtk.EventControllerMotion[] =>
    owner.isSensitive()
        ? queryAllControllers(owner, Gtk.EventControllerMotion).filter((controller) =>
              targets.some(
                  (target) =>
                      target !== undefined && receivesEventsFor(owner, controller.getPropagationLimit(), target),
              ),
          )
        : [];

/**
 * Sets a motion controller's pointer focus as GTK's `update_pointer_focus` does: it receives `leave` before it stops
 * holding the pointer and `enter` after it starts to. While it holds the pointer, its `containsPointer` and `isPointer`
 * report it.
 */
const updatePointerFocus = (
    state: UserEventState,
    controller: Gtk.EventControllerMotion,
    focus: PointerFocus | null,
): void => {
    const wasContaining = state.pointerFocus.has(controller);

    if (focus === null && wasContaining) {
        controller.emit("leave");
    }

    state.pointerFocus.get(controller)?.();
    state.pointerFocus.delete(controller);

    if (focus === null) {
        return;
    }

    state.pointerFocus.set(
        controller,
        patchMethods<Gtk.EventControllerMotion>(controller, {
            containsPointer: () => true,
            isPointer: () => focus.isPointer,
        }),
    );

    if (!wasContaining) {
        controller.emit("enter", focus.point.x, focus.point.y);
    }
};

/** Keeps the pointer over the hovered widgets `isKept` accepts, and drops the pointer focus of the others. */
const keepHovered = (state: UserEventState, isKept: (owner: Gtk.Widget) => boolean): void => {
    state.hovered = state.hovered.filter(isKept);

    for (const [controller, restore] of state.pointerFocus) {
        const owner = controller.getWidget();

        if (owner === null || !state.hovered.includes(owner)) {
            restore();
            state.pointerFocus.delete(controller);
        }
    }
};

/** Forgets the hovered widgets that are no longer in a window, and the pointer focus of their motion controllers. */
const dropUnrooted = (state: UserEventState): void => {
    keepHovered(state, (owner) => owner.getRoot() !== null);
};

/** Forgets where the pointer is: no motion controller holds it. */
const forgetPointer = (state: UserEventState): void => {
    keepHovered(state, () => false);
};

/**
 * Moves the pointer from the widgets it is over onto the path of the target GTK picks at a location, or out of the
 * window, as GTK's `gtk_synthesize_crossing_events` does. The motion controllers of the widgets it leaves receive
 * `leave`, innermost first, then those of the widgets it enters receive `enter`, outermost first.
 */
const crossPointer = (state: UserEventState, location: PressLocation | null): void => {
    const previous = state.hovered;
    const next = location === null ? [] : mappedPath(location.target);
    const targets = [previous[0], next[0]];

    if (targets[0] === targets[1]) {
        return;
    }

    for (const owner of previous.filter((widget) => !next.includes(widget))) {
        for (const controller of crossedControllersFor(owner, targets)) {
            updatePointerFocus(state, controller, null);
        }
    }

    state.hovered = next;

    if (location === null) {
        return;
    }

    for (const owner of next.toReversed()) {
        const point = pointInWidget(location.widget, location.point, owner);

        for (const controller of crossedControllersFor(owner, targets)) {
            updatePointerFocus(state, controller, { isPointer: owner === location.target, point });
        }
    }
};

/**
 * Runs the controllers of a widget in a phase for a motion with no button pressed, as GTK does for a mouse: motion
 * controllers receive `motion`, and a stylus gesture that is not for styluses only emits `proximity`, which consumes
 * the motion. Each gets the point in its widget's coordinates, and reads the held modifiers as the motion's state.
 * Returns whether the motion was consumed.
 */
const hoverPhase = (
    location: PressLocation,
    owner: Gtk.Widget,
    phase: Gtk.PropagationPhase,
    modifiers: Gdk.ModifierType,
): boolean => {
    const { x, y } = pointInWidget(location.widget, location.point, owner);
    const surfacePoint = (): Point =>
        toSurfacePoint(location.native, pointInWidget(location.widget, location.point, location.native));
    let isConsumed = false;

    for (const controller of controllersOn(owner)) {
        if (
            controller.getPropagationPhase() !== phase ||
            !receivesEventsFor(owner, controller.getPropagationLimit(), location.target)
        ) {
            continue;
        }

        if (controller instanceof Gtk.EventControllerMotion) {
            runWithEventState(controller, modifiers, () => controller.emit("motion", x, y));
        } else if (
            controller instanceof Gtk.GestureStylus &&
            !controller.getStylusOnly() &&
            isAppPointerGesture(controller, owner, location.target)
        ) {
            runWithEventState(controller, modifiers, () =>
                handleStylus(controller, MOUSE, surfacePoint, () => controller.emit("proximity", x, y)),
            );
            isConsumed = true;
        }
    }

    return isConsumed;
};

/**
 * Moves the pointer, with no button pressed, onto a point of the widget, or its center, crossing from the widgets it
 * was over. Then the motion reaches the controllers on the path of the widget GTK picks there in GTK's propagation
 * order, until a stylus gesture that is not for styluses only stops it. Each gets the point in its widget's
 * coordinates, exactly as given on the widget the point is in.
 */
const hoverPointer = (state: UserEventState, widget: Gtk.Widget, at?: PointerOptions): void => {
    const location = locatePress(widget, at);

    if (location === null) {
        return;
    }

    dropUnrooted(state);
    crossPointer(state, location);
    const path = mappedPath(location.target);
    const visit = (owner: Gtk.Widget, phase: Gtk.PropagationPhase): boolean =>
        hoverPhase(location, owner, phase, state.modifierState);

    if (path.toReversed().some((owner) => visit(owner, Gtk.PropagationPhase.CAPTURE))) {
        return;
    }

    path.some(
        (owner) =>
            (owner === location.target && visit(owner, Gtk.PropagationPhase.TARGET)) ||
            visit(owner, Gtk.PropagationPhase.BUBBLE),
    );
};

/**
 * Moves the pointer off the window. When `hover` put it over the widget, it leaves the widgets it is over; otherwise
 * the motion controllers of the widget GTK picks at the widget's center and of its ancestors receive `leave`,
 * innermost first.
 */
const unhoverPointer = (state: UserEventState, widget: Gtk.Widget): void => {
    dropUnrooted(state);

    if (state.hovered.includes(widget)) {
        crossPointer(state, null);

        return;
    }

    const target = pressTargetFor(widget);

    for (const owner of mappedPath(target)) {
        for (const controller of motionControllersFor(owner, target)) {
            controller.emit("leave");
        }
    }
};

/** Presses the pointer's button at its point on the widget, or at the widget's center. */
const pressPointer = (sequence: PointerSequence): void => {
    const location = locatePress(sequence.widget, sequence.point);

    if (location === null) {
        return;
    }

    sequence.nPress += 1;
    sequence.at = location.point;
    sequence.offset = { x: 0, y: 0 };
    sequence.target = location.target;
    sequence.stops = sequence.stopsFor(location.target);
    sequence.pressed.clear();
    sequence.released.clear();
    sequence.counted = new Map(
        [...sequence.tracked.values()]
            .filter((tracked) => tracked.isCounting)
            .map((tracked) => [tracked.gesture, tracked.nPress]),
    );
    sequence.tracked.clear();
    runStep(sequence, () => {
        deliver(sequence, "press");
    });
};

/** Moves the pressed pointer to an offset from the point it was pressed at. */
const movePointer = (sequence: PointerSequence, offset: Point): void => {
    sequence.offset = offset;
    runStep(sequence, () => {
        deliver(sequence, "motion");
    });
};

/**
 * Holds the pressed pointer still until GTK's timers fire: click gestures stop counting presses toward a double click,
 * then long-press gestures report the press.
 */
const holdPointer = (sequence: PointerSequence): void => {
    runStep(sequence, () => {
        const held = [...sequence.tracked.values()].filter(handlesSequence);

        for (const tracked of held) {
            stopCounting(tracked);
        }

        for (const tracked of held) {
            if (tracked.isTimerPending && tracked.gesture instanceof Gtk.GestureLongPress) {
                tracked.isTimerPending = false;
                tracked.gesture.emit("pressed", tracked.last.x, tracked.last.y);
            }
        }
    });
};

/** Releases the pointer's button. */
const releasePointer = (sequence: PointerSequence): void => {
    runStep(sequence, () => {
        deliver(sequence, "release");
    });
};

/**
 * Leaves the released pointer still until GTK's double-click timers run out: click gestures stop counting presses and
 * emit `stopped`.
 */
const restPointer = (sequence: PointerSequence): void => {
    runStep(sequence, () => {
        for (const tracked of sequence.tracked.values()) {
            stopCounting(tracked);
        }
    });
};

/** Whether a gesture the app added, or GTK's own handling of a widget, received the last press. */
const isPointerHandled = (sequence: PointerSequence): boolean =>
    [...sequence.tracked.values()].some((tracked) => tracked.native === null) ||
    [...sequence.released].some((stop) => stop.isHandling);

export {
    createPointerSequence,
    emitToHandlers,
    forgetPointer,
    holdPointer,
    hoverPointer,
    isPointerHandled,
    mappedPath,
    movePointer,
    patchMethods,
    pointerGesturesFor,
    pointerPoint,
    pressPointer,
    pressTargetFor,
    releasePointer,
    restPointer,
    runWithEventState,
    unhoverPointer,
    type NativeGesture,
    type NativeStop,
    type Point,
    type PointerOptions,
    type PointerSequence,
};
