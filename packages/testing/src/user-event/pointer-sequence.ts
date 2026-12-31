import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, TYPE_INVALID, typeFromName, typeIsA } from "@gtkx/runtime";
import { emitSignalByName, emulatedProperties, hasSignalListener } from "@gtkx/runtime/internal";
import { future } from "virtual:gtkx-config";
import type { UserEventState } from "./state.js";
import { ancestors, TOPLEVELS, traverse } from "../traversal.js";
import { blockHandlers, unblockHandlers } from "./blocked-handlers.js";
import { controllersOn, queryAllControllers, receivesEventsFor, runsFor } from "./controller.js";
import { enterMenuItem, isMenuItem, trackMenuItemRest } from "./menu-item.js";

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

type SequenceEvent = "press" | "motion" | "release";
type GestureEvent = { kind: SequenceEvent; point: Point; surfacePoint: () => Point };
type GestureSignal = "begin" | "update" | "end" | "cancel" | "sequence-state-changed";
type PointerGesture = Gtk.GestureClick | Gtk.GestureDrag | Gtk.GestureLongPress | Gtk.GestureStylus | Gtk.GestureSwipe;

type NativeGesture = {
    gesture: Gtk.GestureClick;
    pressed: (nPress: number, x: number, y: number) => void;
    released: (nPress: number, x: number, y: number) => void;
    unpairedReleased?: (x: number, y: number) => void;
    stopped?: () => void;
    held?: () => void;
};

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

type NativeStop = {
    widget: Gtk.Widget;
    gestures: NativeGesture[];
    claimsAt: Gtk.Widget | null;
    isHandling: boolean;
    applyOutcome: () => void;
};

type PointerSequenceOptions = {
    button?: number | undefined;
    modifiers?: Gdk.ModifierType | undefined;
    point?: PointerOptions | undefined;
    velocity?: Point | undefined;
    stopsFor?: ((target: Gtk.Widget) => NativeStop[]) | undefined;
    tool?: Gdk.DeviceTool | undefined;
};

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

type PointerTool = Pick<PointerSequence, "tool" | "axes">;
type PressLocation = { widget: Gtk.Widget; point: Point; native: Gtk.Native & Gtk.Widget; target: Gtk.Widget };
type Hover = { location: PressLocation; modifiers: Gdk.ModifierType; pointer: PointerTool };
type PointerFocus = { isPointer: boolean; point: Point };
type EmulatedObject<T extends object> = T & { [emulatedProperties]?: ReadonlyMap<string, unknown> };

const TOP_LEFT: Point = { x: 0, y: 0 };
const PHASE_ORDER = [Gtk.PropagationPhase.CAPTURE, Gtk.PropagationPhase.TARGET, Gtk.PropagationPhase.BUBBLE];

const BUTTON_MASKS: Record<number, Gdk.ModifierType> = {
    [Gdk.BUTTON_PRIMARY]: Gdk.ModifierType.BUTTON1_MASK,
    [Gdk.BUTTON_MIDDLE]: Gdk.ModifierType.BUTTON2_MASK,
    [Gdk.BUTTON_SECONDARY]: Gdk.ModifierType.BUTTON3_MASK,
    8: Gdk.ModifierType.BUTTON4_MASK,
    9: Gdk.ModifierType.BUTTON5_MASK,
};

const MOUSE: PointerTool = { tool: null, axes: new Map() };
const OFF_WINDOW: Point = { x: -1, y: -1 };

const MOTION_EVENT_READER_TYPE_NAMES = [
    "GtkScrolledWindow",
    "AdwTab",
    "AdwTabBox",
    "AdwTabOverviewScrollable",
    "WebKitWebViewBase",
];

const pointerPoint = (widget: Gtk.Widget, options: PointerOptions = {}): Point => ({
    x: options.x ?? widget.getWidth() / 2,
    y: options.y ?? widget.getHeight() / 2,
});

const isSamePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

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

const patchMethods = <T extends object>(instance: T, methods: Partial<T>): (() => void) => {
    const saved = Reflect.ownKeys(methods).map((key) => ({
        key,
        descriptor: Object.getOwnPropertyDescriptor(instance, key),
    }));

    Object.defineProperties(instance, Object.getOwnPropertyDescriptors(methods));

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

const runWithEventState = <T>(controller: Gtk.EventController, state: Gdk.ModifierType, handle: () => T): T => {
    const restore = patchMethods<Gtk.EventController>(controller, { getCurrentEventState: () => state });

    try {
        return handle();
    } finally {
        restore();
    }
};

const eventStateFor = ({ modifiers, button }: PointerSequence, event: SequenceEvent): Gdk.ModifierType =>
    event === "press" ? modifiers : modifiers | (BUTTON_MASKS[button] ?? 0);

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

const pointerGesturesFor = (widget: Gtk.Widget, target: Gtk.Widget): PointerGesture[] =>
    queryAllControllers(widget, Gtk.GestureSingle).filter((gesture) => isAppPointerGesture(gesture, widget, target));

const findNativeGesture = (sequence: PointerSequence, gesture: Gtk.GestureSingle): NativeGesture | null =>
    sequence.stops.flatMap((stop) => stop.gestures).find((native) => native.gesture === gesture) ?? null;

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

const yieldToClaim = (sequence: PointerSequence, tracked: TrackedGesture, isReached: boolean): void => {
    if (isReached) {
        setSequenceState(sequence, tracked, Gtk.EventSequenceState.DENIED);
    } else {
        cancelGesture(sequence, tracked);
    }
};

const propagateOnOwner = (sequence: PointerSequence, emitter: TrackedGesture, state: Gtk.EventSequenceState): void => {
    const group = emitter.gesture.getGroup();

    for (const tracked of trackedOn(sequence, emitter.owner)) {
        if (tracked === emitter) {
            continue;
        }

        if (group.includes(tracked.gesture)) {
            setSequenceState(sequence, tracked, state);
        } else if (state === Gtk.EventSequenceState.CLAIMED) {
            yieldToClaim(sequence, tracked, isPhaseBefore(tracked.gesture, emitter.gesture));
        }
    }
};

const propagateClaim = (sequence: PointerSequence, emitter: TrackedGesture): void => {
    const isCapture = emitter.gesture.getPropagationPhase() === Gtk.PropagationPhase.CAPTURE;
    let isBelow = true;

    for (const widget of [sequence.target, ...ancestors(sequence.target)]) {
        isBelow &&= widget !== emitter.owner;

        for (const tracked of widget === emitter.owner ? [] : trackedOn(sequence, widget)) {
            const isReached = isBelow ? !isCapture : isPhaseBefore(tracked.gesture, emitter.gesture);
            yieldToClaim(sequence, tracked, isReached);
        }
    }
};

const propagateState = (sequence: PointerSequence, emitter: TrackedGesture, state: Gtk.EventSequenceState): void => {
    propagateOnOwner(sequence, emitter, state);

    if (state === Gtk.EventSequenceState.CLAIMED) {
        propagateClaim(sequence, emitter);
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

const handleEvent = (
    sequence: PointerSequence,
    gesture: PointerGesture,
    owner: Gtk.Widget,
    { kind, point }: GestureEvent,
): boolean => {
    if (kind === "press") {
        return pressGesture(sequence, gesture, owner, point);
    }

    const tracked = sequence.tracked.get(gesture);

    if (tracked?.hasPoint !== true) {
        return false;
    }

    const wasRecognized = tracked.isRecognized;
    tracked.last = point;

    if (wasRecognized && kind === "motion") {
        updateGesture(tracked);
    } else if (wasRecognized) {
        endGesture(sequence, tracked);
    }

    const isClaimed = tracked.state === Gtk.EventSequenceState.CLAIMED;

    if (kind === "motion") {
        return isClaimed && tracked.isRecognized;
    }

    tracked.hasPoint = false;

    return isClaimed && wasRecognized;
};

const stylusSignalFor = (sequence: PointerSequence, event: SequenceEvent): "down" | "motion" | "proximity" | "up" => {
    if (event === "press") {
        return "down";
    }

    if (event === "release") {
        return "up";
    }

    return sequence.button === Gdk.BUTTON_PRIMARY ? "motion" : "proximity";
};

const readAxis = ({ tool, axes }: PointerTool, surfacePoint: () => Point, axis: Gdk.AxisUse): [boolean, number] => {
    if (axis === Gdk.AxisUse.X || axis === Gdk.AxisUse.Y) {
        const { x, y } = surfacePoint();

        return [true, axis === Gdk.AxisUse.X ? x : y];
    }

    return tool === null ? [false, 0] : [true, axes.get(axis) ?? 0];
};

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

const handleStylusEvent = (
    sequence: PointerSequence,
    gesture: Gtk.GestureStylus,
    owner: Gtk.Widget,
    event: GestureEvent,
): boolean =>
    handleStylus(gesture, sequence, event.surfacePoint, () => {
        handleEvent(sequence, gesture, owner, event);

        if (gesture.getStylusOnly() && sequence.tool === null) {
            return false;
        }

        gesture.emit(stylusSignalFor(sequence, event.kind), event.point.x, event.point.y);

        return true;
    });

const toSurfacePoint = (native: Gtk.Native & Gtk.Widget, { x, y }: Point): Point => {
    const [offsetX, offsetY] = native.getSurfaceTransform();

    return { x: x + offsetX, y: y + offsetY };
};

const getPressOrigin = ({ widget, target, origin }: PointerSequence): Point => {
    const native = getNativeWidget(target);

    return native === null || isSamePoint(pointInWidget(widget, TOP_LEFT, native), origin)
        ? TOP_LEFT
        : pointInWidget(native, origin, widget);
};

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

const deliver = (sequence: PointerSequence, kind: SequenceEvent): void => {
    const native = getNativeWidget(sequence.target);

    if (native === null || sequence.isGrabbed) {
        return;
    }

    sequence.eventState = eventStateFor(sequence, kind);
    const path = mappedPath(sequence.target);
    const pointIn = (widget: Gtk.Widget): Point => pointInWidget(sequence.widget, getHeldPoint(sequence), widget);
    const surfacePoint = (): Point => toSurfacePoint(native, pointIn(native));

    const handle = (controller: Gtk.EventController, widget: Gtk.Widget): boolean => {
        if (isDrivenGesture(sequence, controller, widget)) {
            const event = { kind, point: pointIn(widget), surfacePoint };

            return controller instanceof Gtk.GestureStylus
                ? handleStylusEvent(sequence, controller, widget, event)
                : handleEvent(sequence, controller, widget, event);
        }

        if (
            kind === "motion" &&
            takesEmulatedMotion(controller, widget) &&
            receivesEventsFor(widget, controller.getPropagationLimit(), sequence.target)
        ) {
            emitMotion(controller, widget, pointIn(widget), sequence.eventState);
        }

        return false;
    };

    const visit = (widget: Gtk.Widget, phase: Gtk.PropagationPhase): boolean => {
        let isConsumed = false;

        for (const controller of controllersOn(widget)) {
            if (controller.getPropagationPhase() === phase && widget.isSensitive()) {
                isConsumed = handle(controller, widget) || isConsumed;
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
            visitStops(sequence, widget, kind),
    );
};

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

const resetGestures = (sequence: PointerSequence, widget: Gtk.Widget): void => {
    sequence.stops = sequence.stops.filter((stop) => stop.widget !== widget);

    runStep(sequence, () => {
        for (const tracked of trackedOn(sequence, widget)) {
            stopCounting(tracked);
            cancelGesture(sequence, tracked);
        }
    });
};

const isGrabbing = (popover: Gtk.Popover, target: Gtk.Widget): boolean =>
    popover.getAutohide() && popover !== target && !target.isAncestor(popover);

const unwatchResets = (sequence: PointerSequence): void => {
    sequence.unwatchResets?.();
    sequence.unwatchResets = null;
};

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

const pressTargetFor = (widget: Gtk.Widget, at?: PointerOptions): Gtk.Widget =>
    locatePress(widget, at)?.target ?? widget;

const pointInWidget = (widget: Gtk.Widget, point: Point, receiver: Gtk.Widget): Point => {
    if (receiver === widget) {
        return point;
    }

    const [, converted] = widget.computePoint(receiver, new Graphene.Point(point));

    return { x: converted.x, y: converted.y };
};

const isMotionEventReader = (widget: Gtk.Widget): boolean =>
    MOTION_EVENT_READER_TYPE_NAMES.some((name) => {
        const type = typeFromName(name);

        return type !== TYPE_INVALID && typeIsA(getInstanceType(widget), type);
    });

const takesEmulatedMotion = (
    controller: Gtk.EventController,
    owner: Gtk.Widget,
): controller is Gtk.EventControllerMotion =>
    controller instanceof Gtk.EventControllerMotion && (hasSignalListener(controller) || !isMotionEventReader(owner));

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

const motionControllersFor = (widget: Gtk.Widget, target: Gtk.Widget): Gtk.EventControllerMotion[] =>
    queryAllControllers(widget, Gtk.EventControllerMotion).filter((controller) => runsFor(controller, widget, target));

const crossedControllersFor = (owner: Gtk.Widget, targets: (Gtk.Widget | undefined)[]): Gtk.EventControllerMotion[] =>
    owner.isSensitive()
        ? queryAllControllers(owner, Gtk.EventControllerMotion).filter((controller) =>
              targets.some(
                  (target) =>
                      target !== undefined && receivesEventsFor(owner, controller.getPropagationLimit(), target),
              ),
          )
        : [];

const emulatePointerFocus = (controller: Gtk.EventControllerMotion, isPointer: boolean): (() => void) =>
    patchMethods<EmulatedObject<Gtk.EventControllerMotion>>(controller, {
        containsPointer: () => true,
        isPointer: () => isPointer,
        [emulatedProperties]: new Map([
            ["contains-pointer", true],
            ["is-pointer", isPointer],
        ]),
    });

const notifyPointerFocus = (
    controller: Gtk.EventControllerMotion,
    previous: { containsPointer: boolean; isPointer: boolean },
): void => {
    controller.freezeNotify();

    if (controller.isPointer() !== previous.isPointer) {
        controller.notify("is-pointer");
    }

    if (controller.containsPointer() !== previous.containsPointer) {
        controller.notify("contains-pointer");
    }

    controller.thawNotify();
};

const enterController = (controller: Gtk.EventControllerMotion, point: Point): void => {
    const owner = controller.getWidget();

    if (owner !== null && isMenuItem(owner)) {
        enterMenuItem(owner);
    }

    controller.emit("enter", point.x, point.y);
};

const updatePointerFocus = (
    state: UserEventState,
    controller: Gtk.EventControllerMotion,
    focus: PointerFocus | null,
): void => {
    const isHeld = state.pointerFocus.has(controller);
    const previous = { containsPointer: controller.containsPointer(), isPointer: controller.isPointer() };

    if (focus === null && isHeld) {
        controller.emit("leave");
    }

    state.pointerFocus.get(controller)?.();
    state.pointerFocus.delete(controller);

    if (focus !== null) {
        state.pointerFocus.set(controller, emulatePointerFocus(controller, focus.isPointer));
    }

    if (focus === null || hasSignalListener(controller)) {
        notifyPointerFocus(controller, previous);
    }

    if (focus !== null && !isHeld) {
        enterController(controller, focus.point);
    }
};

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

const dropUnrooted = (state: UserEventState): void => {
    keepHovered(state, (owner) => owner.getRoot() !== null);
};

const forgetPointer = (state: UserEventState): void => {
    state.hideTooltip?.();
    keepHovered(state, () => false);
    state.position = null;
    state.unwatchTarget?.();
    state.unwatchTarget = null;
};

const leavePath = (state: UserEventState, next: Gtk.Widget[], targets: (Gtk.Widget | undefined)[]): void => {
    for (const owner of state.hovered) {
        for (const controller of next.includes(owner) ? [] : crossedControllersFor(owner, targets)) {
            updatePointerFocus(state, controller, null);
        }

        if (future.v3PointerCrossings) {
            owner.unsetStateFlags(Gtk.StateFlags.PRELIGHT);
        }
    }
};

const enterPath = (state: UserEventState, location: PressLocation, targets: (Gtk.Widget | undefined)[]): void => {
    for (const owner of state.hovered.toReversed()) {
        const point = pointInWidget(location.widget, location.point, owner);

        for (const controller of crossedControllersFor(owner, targets)) {
            updatePointerFocus(state, controller, { isPointer: owner === location.target, point });
        }

        if (future.v3PointerCrossings) {
            owner.setStateFlags(Gtk.StateFlags.PRELIGHT, false);
        }
    }
};

const crossPaths = (state: UserEventState, location: PressLocation | null): void => {
    const next = location === null ? [] : mappedPath(location.target);
    const targets = [state.hovered[0], next[0]];

    if (targets[0] === targets[1]) {
        return;
    }

    leavePath(state, next, targets);
    state.hovered = next;

    if (location !== null) {
        enterPath(state, location, targets);
    }
};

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

const isPointerAt = ({ hovered, position }: UserEventState, location: PressLocation): boolean => {
    if (hovered[0] !== location.target || position?.native !== location.native) {
        return false;
    }

    const { x, y } = pointInWidget(location.widget, location.point, location.native);

    return position.point.x === x && position.point.y === y;
};

const hoverPhase = (
    { location, modifiers, pointer }: Hover,
    owner: Gtk.Widget,
    phase: Gtk.PropagationPhase,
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

const hoverAt = (state: UserEventState, location: PressLocation, pointer: PointerTool): void => {
    crossPointer(state, location);
    const path = mappedPath(location.target);

    const visit = (owner: Gtk.Widget, phase: Gtk.PropagationPhase): boolean =>
        hoverPhase({ location, modifiers: state.modifierState, pointer }, owner, phase);

    if (path.toReversed().some((owner) => visit(owner, Gtk.PropagationPhase.CAPTURE))) {
        return;
    }

    path.some(
        (owner) =>
            (owner === location.target && visit(owner, Gtk.PropagationPhase.TARGET)) ||
            visit(owner, Gtk.PropagationPhase.BUBBLE),
    );
};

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

const moveHeldOffWindow = (state: UserEventState, widget: Gtk.Widget): void => {
    for (const held of state.heldButtons.values()) {
        const native = getNativeWidget(held.target);

        if (native !== null && native.getRoot() === widget.getRoot()) {
            movePointerOnto(held, native, OFF_WINDOW);
        }
    }
};

const unhoverPointer = (state: UserEventState, widget: Gtk.Widget, at?: PointerOptions): void => {
    if (future.v3PointerCrossings && state.heldButtons.size > 0) {
        moveHeldOffWindow(state, widget);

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

const crossingSteps = (...steps: (() => void)[]): (() => void)[] => (future.v3PointerCrossings ? steps : []);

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

const approachPress = (sequence: PointerSequence): void => {
    approachPointer(sequence.state, sequence.widget, sequence.point, {
        tool: sequence.tool,
        axes: new Map([...sequence.axes, [Gdk.AxisUse.PRESSURE, 0]]),
    });
};

const leavePointer = (state: UserEventState): void => {
    crossPointer(state, null);
};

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

const findDismissedPopovers = (target: Gtk.Widget): Gtk.Popover[] =>
    [...traverse(TOPLEVELS)]
        .filter((widget) => widget instanceof Gtk.Popover)
        .filter((popover) => isGrabbing(popover, target));

const dismissPopovers = (target: Gtk.Widget): boolean => {
    const dismissed = findDismissedPopovers(target);

    for (const popover of dismissed.toReversed()) {
        popover.setVisible(false);
    }

    return dismissed.length > 0;
};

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

const movePointer = (sequence: PointerSequence, offset: Point): void => {
    sequence.offset = offset;

    runStep(sequence, () => {
        deliver(sequence, "motion");
    });
};

const holdGesture = (tracked: TrackedGesture): void => {
    if (tracked.isTimerPending && tracked.gesture instanceof Gtk.GestureLongPress) {
        tracked.isTimerPending = false;
        tracked.gesture.emit("pressed", tracked.last.x, tracked.last.y);
    }

    if (tracked.hasPoint) {
        tracked.native?.held?.();
    }
};

const holdPointer = (sequence: PointerSequence): void => {
    runStep(sequence, () => {
        const held = [...sequence.tracked.values()].filter(handlesSequence);

        for (const tracked of held) {
            stopCounting(tracked);
        }

        held.forEach(holdGesture);
    });
};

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

const restPointer = (sequence: PointerSequence): void => {
    runStep(sequence, () => {
        for (const tracked of sequence.tracked.values()) {
            stopCounting(tracked);
        }
    });
};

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
    type EmulatedObject,
    type NativeGesture,
    type NativeStop,
    type Point,
    type PointerOptions,
    type PointerSequence,
    type PointerSequenceOptions,
    type PressLocation,
};
