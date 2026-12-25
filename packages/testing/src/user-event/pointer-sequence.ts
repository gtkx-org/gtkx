import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, TYPE_INVALID, typeFromName, typeIsA } from "@gtkx/runtime";
import { emitSignalByName, emulatedProperties, hasSignalListener } from "@gtkx/runtime/internal";
import { future } from "virtual:gtkx-config";
import { ancestors, TOPLEVELS, traverse } from "../traversal.js";
import { blockHandlers, unblockHandlers } from "./blocked-handlers.js";
import { controllersOn, queryAllControllers, receivesEventsFor, runsFor } from "./controller.js";
import { enterMenuItem, isMenuItem, trackMenuItemRest } from "./menu-item.js";
import type { UserEventState } from "./state.js";

type Point = { x: number; y: number };

/**
 * Options for a pointer helper: the point in the widget the pointer goes to, or, for an accessible object that is not a
 * widget, the point in the object's bounds.
 */
type PointerOptions = {
    /** Horizontal coordinate in the target, in pixels; defaults to the middle of its width. */
    x?: number | undefined;
    /** Vertical coordinate in the target, in pixels; defaults to the middle of its height. */
    y?: number | undefined;
};

/** The point in the widget that pointer options give, each coordinate defaulting to the widget's middle. */
const pointerPoint = (widget: Gtk.Widget, options: PointerOptions = {}): Point => ({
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
 * to a gesture that holds a real event. `unpairedReleased` runs at a release whose press closed a popover and reached
 * no widget, `stopped` with the signal of that name, for a widget that handles it, and `held` when the press is held
 * until GTK's timers fire, for a widget that repeats its response by then.
 */
type NativeGesture = {
    gesture: Gtk.GestureClick;
    pressed: (nPress: number, x: number, y: number) => void;
    released: (nPress: number, x: number, y: number) => void;
    unpairedReleased?: (x: number, y: number) => void;
    stopped?: () => void;
    held?: () => void;
};

/**
 * What GTK keeps for a gesture during a press: its point, the state of the sequence, whether it is recognized and, for
 * a click gesture, the presses it counted since it last stopped, which it keeps through a press that never reaches it.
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
 * widget where the press stops, and the outcome GTK gives the click at the release.
 */
type NativeStop = {
    widget: Gtk.Widget;
    gestures: NativeGesture[];
    claimsAt: Gtk.Widget | null;
    isHandling: boolean;
    applyOutcome: () => void;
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
 * `origin` is where the widget's top-left corner was in its native when the pointer was pressed at `at`, and `position`
 * where `pressPointer` or `movePointerOnto` last put the pointer in that native. `isGrabbed` tells that a popover opened
 * during the press and grabbed the input, and `unwatchResets` ends what `watchResets` started. `isDismissing` tells that
 * the last press closed a popover and reached no widget. `isOnDisplay` tells that the headless display's pointer makes
 * the presses in its place.
 */
type PointerSequence = {
    state: UserEventState;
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
    at: Point;
    origin: Point;
    position: Point;
    offset: Point;
    stops: NativeStop[];
    pressed: Set<NativeStop>;
    tracked: Map<Gtk.Gesture, TrackedGesture>;
    restores: (() => void)[];
    isGrabbed: boolean;
    unwatchResets: (() => void) | null;
    isDismissing: boolean;
    isOnDisplay: boolean;
};

const TOP_LEFT: Point = { x: 0, y: 0 };
const PHASE_ORDER = [Gtk.PropagationPhase.CAPTURE, Gtk.PropagationPhase.TARGET, Gtk.PropagationPhase.BUBBLE];

const isSamePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** The mapped widgets an event on the target travels through: the target, then its ancestors. */
const mappedPath = (target: Gtk.Widget): Gtk.Widget[] =>
    [target, ...ancestors(target)].filter((widget) => widget.getMapped());

const createPointerSequence = (
    state: UserEventState,
    widget: Gtk.Widget,
    options: PointerSequenceOptions = {},
): PointerSequence => ({
    state,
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
    at: { x: 0, y: 0 },
    origin: TOP_LEFT,
    position: TOP_LEFT,
    offset: { x: 0, y: 0 },
    stops: [],
    pressed: new Set(),
    tracked: new Map(),
    restores: [],
    isGrabbed: false,
    unwatchResets: null,
    isDismissing: false,
    isOnDisplay: false,
});

/** Replaces members of an instance, such as methods, until the returned function restores them. */
const patchMethods = <T extends object>(instance: T, methods: Partial<T>): (() => void) => {
    const saved = Reflect.ownKeys(methods).map((key) => ({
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
        tracked.native?.stopped?.();
    }
};

const cancelTimer = (tracked: TrackedGesture): void => {
    if (tracked.isTimerPending && tracked.gesture instanceof Gtk.GestureLongPress) {
        tracked.isTimerPending = false;
        tracked.gesture.emit("cancelled");
    }
};

/**
 * Emits a click gesture's `pressed` or `released`, or runs the handler of GTK's own gesture for it, whose press counts as
 * reaching the native stop of that gesture.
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

    if (signal === "pressed") {
        for (const stop of sequence.stops.filter((candidate) => candidate.gestures.includes(native))) {
            sequence.pressed.add(stop);
        }
    }

    native[signal](nPress, last.x, last.y);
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

/** Whether a gesture handles presses of the button. */
const listensFor = (gesture: Gtk.GestureSingle, button: number): boolean => {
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
        nPress: (sequence.tracked.get(gesture)?.nPress ?? 0) + 1,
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

    return !tracked.hasPoint || (tracked.state === Gtk.EventSequenceState.CLAIMED && tracked.isRecognized);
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

/** A point of a native widget just outside it, where `unhover` moves a pointer with a button held. */
const OFF_WINDOW: Point = { x: -1, y: -1 };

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

/**
 * Where the top-left corner of the pressed widget was at the press, in the widget's coordinates now: away from its
 * corner once the widget has moved in its native.
 */
const getPressOrigin = ({ widget, target, origin }: PointerSequence): Point => {
    const native = getNativeWidget(target);

    return native === null || isSamePoint(pointInWidget(widget, TOP_LEFT, native), origin)
        ? TOP_LEFT
        : pointInWidget(native, origin, widget);
};

/**
 * The point the pressed pointer is at, in the current coordinates of the widget it was pressed on. The pointer moves
 * in the widget's native, so it stays where it is there when the widget moves.
 */
const getHeldPoint = (sequence: PointerSequence): Point => {
    const { at, offset } = sequence;
    const origin = getPressOrigin(sequence);

    return { x: at.x + offset.x + origin.x, y: at.y + offset.y + origin.y };
};

const visitStops = (sequence: PointerSequence, widget: Gtk.Widget, event: SequenceEvent): boolean => {
    for (const stop of sequence.stops.filter((candidate) => candidate.widget === widget)) {
        if (event === "press") {
            sequence.pressed.add(stop);
        } else if (event === "release" && sequence.pressed.has(stop)) {
            stop.applyOutcome();
        }
    }

    return sequence.stops.some((stop) => stop.claimsAt === widget);
};

/**
 * Delivers an event along GTK's propagation path for the target: capture, target, then bubble phase. The press grabs
 * the pointer for the target, so each motion goes along that path wherever the pointer is, and reaches the motion
 * controllers there as well as the gestures, in the order GTK runs each widget's controllers. An event stops at an
 * insensitive widget, and at the widget whose handler opened a popover that grabs the input, which gets the later ones.
 */
const deliver = (sequence: PointerSequence, event: SequenceEvent): void => {
    const native = getNativeWidget(sequence.target);

    if (native === null || sequence.isGrabbed) {
        return;
    }

    sequence.eventState = eventStateFor(sequence, event);
    const path = mappedPath(sequence.target);
    const pointIn = (widget: Gtk.Widget): Point => pointInWidget(sequence.widget, getHeldPoint(sequence), widget);
    const surfacePoint = (): Point => toSurfacePoint(native, pointIn(native));
    const handle = (gesture: PointerGesture, widget: Gtk.Widget): boolean =>
        gesture instanceof Gtk.GestureStylus
            ? handleStylusEvent(sequence, gesture, widget, event, pointIn(widget), surfacePoint)
            : handleEvent(sequence, gesture, widget, event, pointIn(widget));

    const visit = (widget: Gtk.Widget, phase: Gtk.PropagationPhase): boolean => {
        let isConsumed = false;

        for (const controller of controllersOn(widget)) {
            if (controller.getPropagationPhase() !== phase || !widget.isSensitive()) {
                continue;
            }

            if (isDrivenGesture(sequence, controller, widget)) {
                isConsumed = handle(controller, widget) || isConsumed;
            } else if (
                event === "motion" &&
                takesEmulatedMotion(controller, widget) &&
                receivesEventsFor(widget, controller.getPropagationLimit(), sequence.target)
            ) {
                emitMotion(controller, widget, pointIn(widget), sequence.eventState);
            }
        }

        return isConsumed || sequence.isGrabbed;
    };

    if (path.toReversed().some((widget) => !widget.isSensitive() || visit(widget, Gtk.PropagationPhase.CAPTURE))) {
        return;
    }

    path.some(
        (widget) =>
            !widget.isSensitive() ||
            (widget === sequence.target && visit(widget, Gtk.PropagationPhase.TARGET)) ||
            visit(widget, Gtk.PropagationPhase.BUBBLE) ||
            visitStops(sequence, widget, event),
    );
};

/** Runs a step of the sequence while its gestures report the press, also from within a handler of another step. */
const runStep = (sequence: PointerSequence, body: () => void): void => {
    const { eventState, restores } = sequence;
    sequence.restores = [];

    try {
        for (const tracked of sequence.tracked.values()) {
            patchGesture(sequence, tracked);
        }

        body();
    } finally {
        for (const restore of sequence.restores.toReversed()) {
            restore();
        }

        sequence.eventState = eventState;
        sequence.restores = restores;
    }
};

/**
 * Resets the gestures of a widget as GTK does: each stops counting presses and is cancelled, and GTK's own no longer
 * respond to the release.
 */
const resetGestures = (sequence: PointerSequence, widget: Gtk.Widget): void => {
    sequence.stops = sequence.stops.filter((stop) => stop.widget !== widget);
    runStep(sequence, () => {
        for (const tracked of trackedOn(sequence, widget)) {
            stopCounting(tracked);
            cancelGesture(sequence, tracked);
        }
    });
};

/** Whether an open popover takes the input from the target: it hides on a press outside it, and the target is not in it. */
const isGrabbing = (popover: Gtk.Popover, target: Gtk.Widget): boolean =>
    popover.getAutohide() && popover !== target && !target.isAncestor(popover);

/** Stops waiting for GTK to reset gestures of the press. */
const unwatchResets = (sequence: PointerSequence): void => {
    sequence.unwatchResets?.();
    sequence.unwatchResets = null;
};

/**
 * Resets gestures of the press until its release where GTK does: those of a widget that is disabled or hidden, and all
 * of them when a popover opens that grabs the input, such as a context menu a press handler shows. An emission hook
 * runs right after GTK took the grab, wherever the popover is and whatever opened it. It reads only popovers from the
 * emission, as reading any other widget would keep that widget alive after its parent is gone.
 */
const watchResets = (sequence: PointerSequence): void => {
    const path = mappedPath(sequence.target);
    const handlers = path.flatMap((widget) => {
        const reset = (): void => {
            if (!widget.isSensitive() || !widget.getMapped()) {
                resetGestures(sequence, widget);
            }
        };

        return [
            { widget, id: widget.connect("state-flags-changed", reset) },
            { widget, id: widget.connect("unmap", reset) },
        ];
    });
    const disconnect = (): void => {
        for (const { widget, id } of handlers) {
            widget.disconnect(id);
        }
    };
    const signalId = GObject.signalLookup("map", Gtk.Widget);
    const hookId = GObject.signalAddEmissionHook(signalId, 0, (_hint, values) => {
        const popover = values.find((value) => GObject.typeCheckValueHolds(value, Gtk.Popover))?.getObject();

        if (!(popover instanceof Gtk.Popover) || !isGrabbing(popover, sequence.target)) {
            return true;
        }

        sequence.isGrabbed = true;
        sequence.unwatchResets = null;
        disconnect();

        for (const widget of path) {
            resetGestures(sequence, widget);
        }

        return false;
    });

    sequence.unwatchResets = () => {
        disconnect();
        GObject.signalRemoveEmissionHook(signalId, hookId);
    };
};

type PressLocation = { widget: Gtk.Widget; point: Point; native: Gtk.Native & Gtk.Widget; target: Gtk.Widget };

/**
 * Where a press at a point of the widget, or at its center, lands: the widget and the point in it, the widget's native,
 * and the target GTK picks there, the deepest widget that can be targeted. When that is outside the widget, as when the
 * widget is scrolled out of view or covered, the target is the deepest one the widget has at the point.
 */
const locatePress = (
    widget: Gtk.Widget,
    at: PointerOptions = {},
    flags: Gtk.PickFlags = Gtk.PickFlags.DEFAULT,
): PressLocation | null => {
    const native = getNativeWidget(widget);

    if (native === null) {
        return null;
    }

    const point = pointerPoint(widget, at);
    const [, origin] = widget.computePoint(native, new Graphene.Point(point));
    const picked = native.pick(origin.x, origin.y, flags);
    const isInside = picked !== null && (picked === widget || picked.isAncestor(widget));
    const target = isInside ? picked : (widget.pick(point.x, point.y, flags) ?? widget);

    return { widget, point, native, target };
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

/**
 * Widget types whose own motion controllers read the current event in their `motion` handler and log a critical without
 * one: GtkScrolledWindow shows its overlay scrollbars, libadwaita's tabs and the containers of a tab bar and a tab
 * overview check the pointer's input source, and WebKit passes the motion to the web process.
 */
const MOTION_EVENT_READER_TYPE_NAMES = [
    "GtkScrolledWindow",
    "AdwTab",
    "AdwTabBox",
    "AdwTabOverviewScrollable",
    "WebKitWebViewBase",
];

const isMotionEventReader = (widget: Gtk.Widget): boolean =>
    MOTION_EVENT_READER_TYPE_NAMES.some((name) => {
        const type = typeFromName(name);

        return type !== TYPE_INVALID && typeIsA(getInstanceType(widget), type);
    });

/**
 * Whether a controller of the widget receives emulated `motion`, which has no event to read: every motion controller
 * does, except one with no JavaScript listener on a widget of a type that reads the motion's event.
 */
const takesEmulatedMotion = (
    controller: Gtk.EventController,
    owner: Gtk.Widget,
): controller is Gtk.EventControllerMotion =>
    controller instanceof Gtk.EventControllerMotion && (hasSignalListener(controller) || !isMotionEventReader(owner));

/** Emits `motion` on a motion controller of the widget, whose handlers read the given state as the event's. */
const emitMotion = (
    controller: Gtk.EventControllerMotion,
    owner: Gtk.Widget,
    { x, y }: Point,
    eventState: Gdk.ModifierType,
): void => {
    runWithEventState(controller, eventState, () => controller.emit("motion", x, y));

    if (isMenuItem(owner)) {
        trackMenuItemRest();
    }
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
 * Makes a motion controller report that it holds the pointer, through its methods and to what reads its properties from
 * JavaScript, until the returned function restores it.
 */
const emulatePointerFocus = (controller: Gtk.EventControllerMotion, isPointer: boolean): (() => void) =>
    patchMethods<Gtk.EventControllerMotion & { [emulatedProperties]?: ReadonlyMap<string, unknown> }>(controller, {
        containsPointer: () => true,
        isPointer: () => isPointer,
        [emulatedProperties]: new Map([
            ["contains-pointer", true],
            ["is-pointer", isPointer],
        ]),
    });

/**
 * Sets a motion controller's pointer focus as GTK's `update_pointer_focus` does: it receives `leave` before it stops
 * holding the pointer and `enter` after it starts to, and in between it notifies `contains-pointer` and `is-pointer`
 * when they change. GTK's own handlers read the values GTK keeps, which only a real pointer sets. So they are notified
 * only when the pointer leaves, when a menu item's drops the timer a motion over the item started, and `enterMenuItem`
 * does what a menu item's does when the pointer enters.
 */
const updatePointerFocus = (
    state: UserEventState,
    controller: Gtk.EventControllerMotion,
    focus: PointerFocus | null,
): void => {
    const isHeld = state.pointerFocus.has(controller);
    const wasContaining = controller.containsPointer();
    const wasPointer = controller.isPointer();

    if (focus === null && isHeld) {
        controller.emit("leave");
    }

    state.pointerFocus.get(controller)?.();
    state.pointerFocus.delete(controller);

    if (focus !== null) {
        state.pointerFocus.set(controller, emulatePointerFocus(controller, focus.isPointer));
    }

    if (focus === null || hasSignalListener(controller)) {
        controller.freezeNotify();

        if (controller.isPointer() !== wasPointer) {
            controller.notify("is-pointer");
        }

        if (controller.containsPointer() !== wasContaining) {
            controller.notify("contains-pointer");
        }

        controller.thawNotify();
    }

    if (focus !== null && !isHeld) {
        const owner = controller.getWidget();

        if (owner !== null && isMenuItem(owner)) {
            enterMenuItem(owner);
        }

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
    state.hideTooltip?.();
    keepHovered(state, () => false);
    state.position = null;
    state.unwatchTarget?.();
    state.unwatchTarget = null;
};

/**
 * Crosses from the widgets the pointer is over onto the path of the location's target, or out of the window, as GTK's
 * `gtk_synthesize_crossing_events` does: the motion controllers of the widgets it leaves receive `leave`, innermost
 * first, then those of the widgets it enters receive `enter`, outermost first. Under `future.v3PointerCrossings`, each
 * widget it leaves loses the `:hover` state, and each widget it is over takes it.
 */
const crossPaths = (state: UserEventState, location: PressLocation | null): void => {
    const previous = state.hovered;
    const next = location === null ? [] : mappedPath(location.target);
    const targets = [previous[0], next[0]];

    if (targets[0] === targets[1]) {
        return;
    }

    for (const owner of previous) {
        for (const controller of next.includes(owner) ? [] : crossedControllersFor(owner, targets)) {
            updatePointerFocus(state, controller, null);
        }

        if (future.v3PointerCrossings) {
            owner.unsetStateFlags(Gtk.StateFlags.PRELIGHT);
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

        if (future.v3PointerCrossings) {
            owner.setStateFlags(Gtk.StateFlags.PRELIGHT, false);
        }
    }
};

/**
 * Moves the pointer from the widgets it is over onto the path of the target GTK picks at a location, or out of the
 * window, crossing as GTK does. Under `future.v3PointerCrossings`, a pointer that moves onto another surface, such as
 * a popover or another window, first leaves every widget of the surface it was on, as GTK does when the compositor
 * moves the pointer between surfaces.
 */
const crossPointer = (state: UserEventState, location: PressLocation | null): void => {
    state.hideTooltip?.();
    dropUnrooted(state);
    const [from] = state.hovered;

    if (
        future.v3PointerCrossings &&
        from !== undefined &&
        location !== null &&
        from.getNative() !== location.target.getNative()
    ) {
        crossPaths(state, null);
    }

    crossPaths(state, location);
    state.position =
        location === null
            ? null
            : { native: location.native, point: pointInWidget(location.widget, location.point, location.native) };

    watchTarget(state);
};

/**
 * Re-picks the pointer when the widget it is over unmaps, as GTK's `gtk_window_update_pointer_focus_on_state_change`
 * does when a widget under the pointer is hidden or removed: the pointer crosses from it onto the widget GTK now picks
 * at the same point, with no motion. When the native it is over unmaps, it leaves the native's widgets. Without
 * `future.v3PointerCrossings`, only a menu item re-picks it, so that the timer a motion over the item started does not
 * act on a closed menu.
 */
const watchTarget = (state: UserEventState): void => {
    state.unwatchTarget?.();
    state.unwatchTarget = null;
    const [target] = state.hovered;

    if (target === undefined || !(future.v3PointerCrossings || state.hovered.some(isMenuItem))) {
        return;
    }

    const handlerId = target.connect("unmap", () => {
        repickPointer(state);
    });
    state.unwatchTarget = () => {
        target.disconnect(handlerId);
    };
};

const repickPointer = (state: UserEventState): void => {
    const { position } = state;

    if (position === null || !position.native.getMapped()) {
        crossPointer(state, null);

        return;
    }

    const { native, point } = position;
    const target = native.pick(point.x, point.y, Gtk.PickFlags.DEFAULT) ?? native;
    crossPointer(state, { widget: native, point, native, target });
};

/** Whether the pointer is at the location: over its target, at the same point of the same native. */
const isPointerAt = ({ hovered, position }: UserEventState, location: PressLocation): boolean => {
    if (hovered[0] !== location.target || position?.native !== location.native) {
        return false;
    }

    const { x, y } = pointInWidget(location.widget, location.point, location.native);

    return position.point.x === x && position.point.y === y;
};

/**
 * Runs the controllers of a widget in a phase for a motion with no button pressed, as GTK does for a mouse or a
 * hovering tablet tool: motion controllers receive `motion`, and a stylus gesture emits `proximity`, which consumes
 * the motion, unless it is for styluses only and a mouse moves. Each gets the point in its widget's coordinates, and
 * reads the held modifiers as the motion's state. Returns whether the motion was consumed.
 */
const hoverPhase = (
    location: PressLocation,
    owner: Gtk.Widget,
    phase: Gtk.PropagationPhase,
    modifiers: Gdk.ModifierType,
    pointer: PointerTool,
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

        if (takesEmulatedMotion(controller, owner)) {
            emitMotion(controller, owner, { x, y }, modifiers);
        } else if (
            controller instanceof Gtk.GestureStylus &&
            (pointer.tool !== null || !controller.getStylusOnly()) &&
            isAppPointerGesture(controller, owner, location.target)
        ) {
            runWithEventState(controller, modifiers, () =>
                handleStylus(controller, pointer, surfacePoint, () => controller.emit("proximity", x, y)),
            );
            isConsumed = true;
        }
    }

    return isConsumed;
};

/**
 * Moves the pointer, with no button pressed, onto a location, crossing from the widgets it was over. Then the motion
 * reaches the controllers on the path of the target in GTK's propagation order, until a stylus gesture stops it. Each
 * gets the point in its widget's coordinates, exactly as given on the widget the point is in.
 */
const hoverAt = (state: UserEventState, location: PressLocation, pointer: PointerTool): void => {
    crossPointer(state, location);
    const path = mappedPath(location.target);
    const visit = (owner: Gtk.Widget, phase: Gtk.PropagationPhase): boolean =>
        hoverPhase(location, owner, phase, state.modifierState, pointer);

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
 * Moves a mouse pointer onto a point of the widget, or its center. Under `future.v3PointerCrossings`, a pointer with a
 * button held moves as GTK's implicit grab has it: the motion reaches the widget that took the press, and the pointer
 * crosses onto the widget under it only at the release.
 */
const hoverPointer = (state: UserEventState, widget: Gtk.Widget, at?: PointerOptions): void => {
    if (future.v3PointerCrossings && state.heldButtons.size > 0) {
        for (const held of state.heldButtons.values()) {
            movePointerOnto(held, widget, at);
        }

        return;
    }

    const location = locatePress(widget, at);

    if (location !== null) {
        hoverAt(state, location, MOUSE);
    }
};

/**
 * Moves the pointer off the window. When the pointer is over the widget, it leaves the widgets it is over; otherwise
 * the motion controllers of the widget GTK picks at a point of the widget, or its center, and of its ancestors receive
 * `leave`, innermost first. Under `future.v3PointerCrossings`, a pointer with a button held in the widget's window moves off it
 * as GTK's implicit grab has it: the motion reaches the widget that took the press, and the pointer leaves the
 * window's widgets only at the release.
 */
const unhoverPointer = (state: UserEventState, widget: Gtk.Widget, at?: PointerOptions): void => {
    if (future.v3PointerCrossings && state.heldButtons.size > 0) {
        for (const held of state.heldButtons.values()) {
            const native = getNativeWidget(held.target);

            if (native !== null && native.getRoot() === widget.getRoot()) {
                movePointerOnto(held, native, OFF_WINDOW);
            }
        }

        return;
    }

    dropUnrooted(state);

    if (state.hovered.includes(widget)) {
        crossPointer(state, null);

        return;
    }

    const target = pressTargetFor(widget, at);

    for (const owner of mappedPath(target)) {
        for (const controller of motionControllersFor(owner, target)) {
            controller.emit("leave");
        }
    }
};

/** The steps that move the pointer as a user's does, which run only under `future.v3PointerCrossings`. */
const crossingSteps = (...steps: (() => void)[]): (() => void)[] => (future.v3PointerCrossings ? steps : []);

/**
 * Moves the pointer, with no button pressed, onto a point of the widget, or its center, unless it is there already, as
 * a user's pointer moves before it presses or scrolls there.
 */
const approachPointer = (
    state: UserEventState,
    widget: Gtk.Widget,
    at?: PointerOptions,
    pointer: PointerTool = MOUSE,
): void => {
    const location = locatePress(widget, at);

    if (location !== null && !isPointerAt(state, location)) {
        hoverAt(state, location, pointer);
    }
};

/**
 * Moves the sequence's mouse or tablet tool, with no button pressed and touching nothing, onto the point it will
 * press, unless it is there already.
 */
const approachPress = (sequence: PointerSequence): void => {
    approachPointer(sequence.state, sequence.widget, sequence.point, {
        tool: sequence.tool,
        axes: new Map([...sequence.axes, [Gdk.AxisUse.PRESSURE, 0]]),
    });
};

/** Moves the pointer off the window, leaving the widgets it is over. */
const leavePointer = (state: UserEventState): void => {
    crossPointer(state, null);
};

/**
 * Runs `move`, which moves the display's pointer, while the motion controllers that hold the pointer already receive
 * none of the given crossings and no notification.
 */
const withoutCrossings = async <T>(
    state: UserEventState,
    crossings: ("enter" | "leave")[],
    move: () => Promise<T>,
): Promise<T> => {
    const entered = [...state.pointerFocus.keys()];
    const signalIds = ["notify", ...crossings].map((signal) => GObject.signalLookup(signal, Gtk.EventControllerMotion));
    const applyToEntered = (apply: typeof blockHandlers): void => {
        for (const controller of entered) {
            for (const signalId of signalIds) {
                apply(controller, signalId);
            }
        }
    };
    applyToEntered(blockHandlers);

    try {
        return await move();
    } finally {
        applyToEntered(unblockHandlers);
    }
};

/**
 * Runs `arrive`, which moves the display's pointer onto a widget. Under `future.v3PointerCrossings`, the pointer is over
 * that widget already, and GTK moves it from then on: it enters the widgets there with the display's pointer, but their
 * motion controllers have received `enter` and do not receive it again.
 */
const handOverPointer = async <T>(state: UserEventState, arrive: () => Promise<T>): Promise<T> => {
    if (!future.v3PointerCrossings) {
        return arrive();
    }

    return withoutCrossings(state, ["enter"], async () => {
        const arrival = await arrive();
        forgetPointer(state);

        return arrival;
    });
};

/**
 * Runs `use`, which moves the display's pointer onto a widget and off the window again. The widgets the pointer is over
 * already keep it: their motion controllers receive neither crossing. Under `future.v3PointerCrossings`, the pointer
 * then crosses onto the widget GTK picks where it is, as `use` may have hidden the one it was over, and the widgets it
 * is over take back the `:hover` state GTK cleared.
 */
const lendPointer = async (state: UserEventState, use: () => Promise<void>): Promise<void> => {
    if (!future.v3PointerCrossings) {
        await withoutCrossings(state, ["enter", "leave"], use);

        return;
    }

    state.unwatchTarget?.();
    state.unwatchTarget = null;
    await withoutCrossings(state, ["enter", "leave"], use);
    repickPointer(state);

    for (const owner of state.hovered) {
        owner.setStateFlags(Gtk.StateFlags.PRELIGHT, false);
    }
};

/**
 * Where the pressed pointer is after it moved: the widget GTK picks under it in the native it was pressed in, or none
 * when it is off that native.
 */
const locateHeldPointer = (sequence: PointerSequence): PressLocation | null => {
    const native = getNativeWidget(sequence.target);
    const point = getHeldPoint(sequence);

    if (native === null) {
        return null;
    }

    const { x, y } = pointInWidget(sequence.widget, point, native);
    const picked = native.pick(x, y, Gtk.PickFlags.DEFAULT);

    return picked === null ? null : { widget: sequence.widget, point, native, target: picked };
};

/** The open popovers that hide on a press outside them and that the pressed target is not in, innermost last. */
const findDismissedPopovers = (target: Gtk.Widget): Gtk.Popover[] =>
    [...traverse(TOPLEVELS)]
        .filter((widget) => widget instanceof Gtk.Popover)
        .filter((popover) => isGrabbing(popover, target));

/** Closes the open popovers a press on the target dismisses, innermost first, and returns whether there were any. */
const dismissPopovers = (target: Gtk.Widget): boolean => {
    const dismissed = findDismissedPopovers(target);

    for (const popover of dismissed.toReversed()) {
        popover.setVisible(false);
    }

    return dismissed.length > 0;
};

/**
 * Presses the pointer's button at its point on the widget, or at the widget's center. A press outside an open popover
 * closes it and reaches no widget, as GDK drops it, but not its release.
 */
const pressPointer = (sequence: PointerSequence): void => {
    const location = locatePress(sequence.widget, sequence.point);

    if (location === null) {
        return;
    }

    sequence.state.hideTooltip?.();
    sequence.at = location.point;
    sequence.origin = pointInWidget(sequence.widget, TOP_LEFT, location.native);
    sequence.position = pointInWidget(sequence.widget, location.point, location.native);
    sequence.offset = { x: 0, y: 0 };
    sequence.target = location.target;
    sequence.isDismissing = dismissPopovers(location.target);

    if (sequence.isDismissing) {
        sequence.stops = [];

        return;
    }

    sequence.stops = sequence.stopsFor(location.target);
    sequence.pressed.clear();
    sequence.isGrabbed = false;

    for (const tracked of sequence.tracked.values()) {
        tracked.hasPoint = false;

        if (!tracked.isCounting) {
            sequence.tracked.delete(tracked.gesture);
        }
    }

    watchResets(sequence);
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
 * then long-press gestures report the press and GTK's own widgets repeat their response to it.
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

            if (tracked.hasPoint) {
                tracked.native?.held?.();
            }
        }
    });
};

/**
 * Moves the pressed pointer onto a point of the widget, or its center, unless it is there already. The motion reaches
 * the path of the widget it was pressed on, as GTK sends motion during the press. A widget in another window is off
 * the native the pointer was pressed in, so the pointer moves just outside that native. Whether the pointer is there
 * already is compared in the native: GTK converts a point to an ancestor's coordinates exactly, but inverts a matrix to
 * convert it to a descendant's, which rounds differently from one build of Graphene to another.
 */
const movePointerOnto = (sequence: PointerSequence, widget: Gtk.Widget, at: PointerOptions = {}): void => {
    const native = getNativeWidget(sequence.target);
    const [owner, point] =
        native !== null && native.getRoot() !== widget.getRoot()
            ? [native, OFF_WINDOW]
            : [widget, pointerPoint(widget, at)];
    const position = pointInWidget(owner, point, native ?? sequence.widget);

    if (isSamePoint(position, sequence.position)) {
        return;
    }

    const { x, y } = pointInWidget(owner, point, sequence.widget);
    const origin = getPressOrigin(sequence);
    sequence.position = position;
    movePointer(sequence, { x: x - sequence.at.x - origin.x, y: y - sequence.at.y - origin.y });
};

/**
 * Releases a button whose press closed a popover. GTK never saw that press, so its own click gestures on the path get an
 * unpaired release, which chooses a menu item.
 */
const releaseUnpaired = (sequence: PointerSequence): void => {
    for (const stop of sequence.stopsFor(sequence.target)) {
        const { x, y } = pointInWidget(sequence.widget, getHeldPoint(sequence), stop.widget);

        for (const { unpairedReleased } of stop.gestures) {
            if (unpairedReleased !== undefined) {
                sequence.pressed.add(stop);
                unpairedReleased(x, y);
            }
        }
    }
};

/**
 * Releases the pointer's button. Under `future.v3PointerCrossings`, a pointer that moved while pressed first crosses
 * from the widget it was pressed on onto the widget GTK picks under it, as GTK does when the press ends.
 */
const releasePointer = (sequence: PointerSequence): void => {
    if (future.v3PointerCrossings && (sequence.offset.x !== 0 || sequence.offset.y !== 0)) {
        crossPointer(sequence.state, locateHeldPointer(sequence));
    }

    if (sequence.isDismissing) {
        releaseUnpaired(sequence);

        return;
    }

    runStep(sequence, () => {
        deliver(sequence, "release");
    });
    unwatchResets(sequence);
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
    sequence.isOnDisplay ||
    [...sequence.tracked.values()].some((tracked) => tracked.native === null) ||
    [...sequence.pressed].some((stop) => stop.isHandling);

export {
    approachPointer,
    approachPress,
    createPointerSequence,
    crossingSteps,
    emitToHandlers,
    forgetPointer,
    handOverPointer,
    holdPointer,
    hoverPointer,
    isPointerHandled,
    leavePointer,
    lendPointer,
    listensFor,
    locatePress,
    mappedPath,
    movePointer,
    movePointerOnto,
    patchMethods,
    pointerGesturesFor,
    pointerPoint,
    pointInWidget,
    findDismissedPopovers,
    pressPointer,
    pressTargetFor,
    releasePointer,
    restPointer,
    runWithEventState,
    unhoverPointer,
    unwatchResets,
    type NativeGesture,
    type NativeStop,
    type Point,
    type PointerOptions,
    type PointerSequence,
    type PointerSequenceOptions,
    type PressLocation,
};
