import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { getInstanceType, typeName } from "@gtkx/runtime";
import { runInAct } from "./act.js";
import { usageError } from "./usage-error.js";
import { patchMethods } from "./user-event/pointer-sequence.js";
import { defaultState } from "./user-event/state.js";

/**
 * A signal emission built but not yet delivered. GObject has no event object to construct, so this
 * records the target, signal, and arguments {@link fireEvent} will emit.
 */
type WidgetEvent = {
    /** The GObject instance the signal is emitted on. */
    target: Pick<GObject.Object, "__type__">;
    /** Name of the signal to emit. */
    signalName: string;
    /** Arguments passed to the signal handlers. */
    args: unknown[];
};

const requireObject = (target: object): GObject.Object => {
    if (!(target instanceof GObject.Object)) {
        throw usageError(new TypeError("Expected a GObject instance"));
    }

    return target;
};

/**
 * Records a signal emission without delivering it, so it can be inspected or held and passed to
 * {@link fireEvent} later.
 *
 * @param target The GObject instance the signal would be emitted on.
 * @param signalName Name of the signal to emit.
 * @param args Arguments to pass to the signal handlers.
 * @returns The recorded emission.
 */
const createEvent = (
    target: Pick<GObject.Object, "__type__">,
    signalName: string,
    ...args: unknown[]
): WidgetEvent => ({
    target: requireObject(target),
    signalName,
    args,
});

const requireSignal = (target: GObject.Object, signalName: string): void => {
    const [isKnown] = GObject.signalParseName(signalName, getInstanceType(target), false);

    if (!isKnown) {
        throw usageError(
            new TypeError(
                `Unable to fire an event: ${typeName(getInstanceType(target)) ?? "the object"} has no signal "${signalName}"`,
            ),
        );
    }
};

/** Emits a recorded signal emission outside act, for a helper whose step already runs in one. */
const emitEvent = (event: WidgetEvent): void => {
    const target = requireObject(event.target);
    requireSignal(target, event.signalName);

    const restore =
        target instanceof Gtk.EventController
            ? patchMethods<Gtk.EventController>(target, {
                  getCurrentEventState: () => defaultState.modifierState,
              })
            : () => undefined;

    try {
        Reflect.apply(GObject.signalEmit, undefined, [target, event.signalName, ...event.args]);
    } finally {
        restore();
    }
};

const dispatchEvent = (event: WidgetEvent): Promise<void> =>
    runInAct(() => {
        emitEvent(event);
    });

const isWidgetEvent = (value: object): value is WidgetEvent =>
    "target" in value &&
    "signalName" in value &&
    "args" in value &&
    typeof value.signalName === "string" &&
    Array.isArray(value.args);

/**
 * Emits a recorded signal emission inside React's act environment, so the state updates of its handlers are
 * flushed before the promise resolves, which it does while work that a handler started goes on setting state. On an event controller, handlers read the modifiers `userEvent` holds
 * with `getCurrentEventState()`.
 *
 * @param event An emission built by {@link createEvent}.
 */
function fireEvent(event: WidgetEvent): Promise<void>;
/**
 * Emits a GObject signal on a widget or object inside React's act environment, so the state updates of its
 * handlers are flushed before the promise resolves, which it does while work that a handler started goes on
 * setting state. On an event controller, handlers read the modifiers
 * `userEvent` holds with `getCurrentEventState()`.
 *
 * @param target The GObject instance to emit the signal on.
 * @param signalName Name of the signal to emit.
 * @param args Arguments passed to the signal handlers.
 */
function fireEvent(target: Pick<GObject.Object, "__type__">, signalName: string, ...args: unknown[]): Promise<void>;

function fireEvent(
    eventOrTarget: WidgetEvent | Pick<GObject.Object, "__type__">,
    signalName?: string,
    ...args: unknown[]
): Promise<void> {
    if (signalName === undefined && isWidgetEvent(eventOrTarget)) {
        return dispatchEvent(eventOrTarget);
    }

    if (signalName === undefined) {
        throw usageError(new Error("Unable to fire an event: pass a signal name, or an event built by createEvent."));
    }

    const target = requireObject(eventOrTarget);

    return dispatchEvent({ target, signalName, args });
}

export { createEvent, emitEvent, fireEvent, type WidgetEvent };
