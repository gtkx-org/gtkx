import type * as GObject from "@gtkx/gi/gobject";
import type { SignalMap, SignalName } from "@gtkx/runtime/internal";
import { offSignal, onSignal, type SignalHandler } from "@gtkx/runtime";
import { useEffectEvent, useLayoutEffect } from "react";

/** Options for {@link useSignal}. */
type UseSignalOptions = {
    /** Runs the handler after the object's own default handler rather than before it. */
    isAfter?: boolean;
    /** Invokes the handler once, with no arguments, as soon as the signal is connected. */
    isImmediate?: boolean;
};

/**
 * Connects a handler to a GObject signal for the lifetime of the component, reconnecting when the object changes.
 *
 * Each emission runs the handler from the latest committed render, so it does not have to be stable and a changing
 * handler never reconnects the signal. Pass the instance itself, such as state set from a callback ref; a mutable ref
 * object is not a subscription target. A registered class's declared signals are accepted by name; annotate the
 * handler's parameters.
 *
 * @param signal The signal name, optionally with a `::detail` suffix.
 * @param options `isAfter` runs the handler after the default handler; `isImmediate` also invokes it on connect.
 */
function useSignal<T extends Pick<GObject.Object, "__signals__" | "__type__">, S extends SignalName<T>>(
    object: T | null | undefined,
    signal: S,
    handler: SignalMap<T>[S],
    { isAfter = false, isImmediate = false }: UseSignalOptions = {},
): void {
    const emit = useEffectEvent(handler as SignalHandler);

    useLayoutEffect(() => {
        if (object == null) {
            return;
        }

        onSignal(object, signal, emit, isAfter);

        try {
            if (isImmediate) {
                emit();
            }
        } catch (error) {
            offSignal(object, signal, emit);
            throw error;
        }

        return () => {
            offSignal(object, signal, emit);
        };
    }, [object, signal, isAfter, isImmediate]);
}

export { useSignal };
