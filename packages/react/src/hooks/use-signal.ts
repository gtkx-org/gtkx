import type * as GObject from "@gtkx/gi/gobject";
import type { SignalName, TypedSignalHandler } from "@gtkx/runtime/internal";
import { offSignal, onSignal, type SignalHandler } from "@gtkx/runtime";
import { useCallback } from "react";
import { dispatchEvent, isMutatingTree } from "../reconciler/host-config.js";
import { isRowNotification } from "../reconciler/list-changes.js";
import { useConnection } from "./use-connection.js";
import { useLatestRef } from "./use-latest-ref.js";

/** Options for {@link useSignal}. */
type UseSignalOptions = {
    /**
     * Runs the handler after the object's own default handler rather than before it. An `on…` prop always runs before a
     * default handler that runs last, such as that of `insert-text`. To run after it, keep the element's object in state
     * from its ref and connect to it here.
     */
    isAfter?: boolean;
    /** Invokes the handler once, with no arguments, as soon as the signal is connected. */
    isImmediate?: boolean;
};

/** @inline */
type ImmediateHandler<H> = H extends (...args: infer A) => infer R ? (...args: Partial<A>) => R : never;

/**
 * Connects a handler to a GObject signal for the lifetime of the component, reconnecting when the object changes.
 *
 * Each emission runs the handler from the latest committed render, so it does not have to be stable and a changing
 * handler never reconnects the signal. Pass the instance itself, such as state set from a callback ref; a mutable ref
 * object is not a subscription target. The signal stays connected while a `Suspense` boundary around the component shows
 * its fallback, and a hidden `Activity` disconnects it until it is shown again.
 *
 * To keep the object's default handler from running, such as the one of `copy-clipboard` that copies the selected text,
 * call `GObject.signalStopEmissionByName(object, "copy-clipboard")` in the handler, which also skips the handlers
 * connected after it. The handler of an `on…` prop can do the same. Returning `true` has this effect only for some
 * signals whose handlers return a boolean, such as `close-request`.
 *
 * A `notify` handler on a `Gtk.ListItem`, `Gtk.ColumnViewCell`, `Gtk.ColumnViewRow` or `Gtk.ListHeader` runs in a
 * microtask after the notification, so it can change the list.
 *
 * A registered class's declared signals are accepted by name; the handler's parameters are typed under
 * `future.v3ExactHandlerTypes`, so annotate them without it. A signal no generated type declares, such as `source-setup`
 * on GStreamer's `playbin`, is named with `GObject.undeclared`, and its handler receives `unknown` arguments, converted
 * as their GTypes say.
 *
 * @param signal The signal name, optionally with a `::detail` suffix.
 * @param options `isAfter` runs the handler after the default handler.
 */
function useSignal<T extends Pick<GObject.Object, "__signals__" | "__type__">, S extends SignalName<T>>(
    object: T | null | undefined,
    signal: S,
    handler: TypedSignalHandler<T, S>,
    options?: UseSignalOptions & { isImmediate?: false },
): void;
/**
 * Connects a handler to a GObject signal for the lifetime of the component, reconnecting when the object changes. With
 * `isImmediate`, it also invokes the handler once, with no arguments, as soon as the signal is connected, so the
 * handler's parameters are typed as possibly `undefined`.
 *
 * Each emission runs the handler from the latest committed render, so it does not have to be stable and a changing
 * handler never reconnects the signal. Pass the instance itself, such as state set from a callback ref; a mutable ref
 * object is not a subscription target. The signal stays connected while a `Suspense` boundary around the component shows
 * its fallback, and a hidden `Activity` disconnects it until it is shown again.
 *
 * To keep the object's default handler from running, such as the one of `copy-clipboard` that copies the selected text,
 * call `GObject.signalStopEmissionByName(object, "copy-clipboard")` in the handler, which also skips the handlers
 * connected after it. The handler of an `on…` prop can do the same. Returning `true` has this effect only for some
 * signals whose handlers return a boolean, such as `close-request`.
 *
 * A `notify` handler on a `Gtk.ListItem`, `Gtk.ColumnViewCell`, `Gtk.ColumnViewRow` or `Gtk.ListHeader` runs in a
 * microtask after the notification, so it can change the list.
 *
 * @param signal The signal name, optionally with a `::detail` suffix.
 * @param options `isAfter` runs the handler after the default handler; `isImmediate` also invokes it on connect.
 */
function useSignal<T extends Pick<GObject.Object, "__signals__" | "__type__">, S extends SignalName<T>>(
    object: T | null | undefined,
    signal: S,
    handler: ImmediateHandler<TypedSignalHandler<T, S>>,
    options: UseSignalOptions,
): void;
function useSignal<T extends Pick<GObject.Object, "__signals__" | "__type__">, S extends SignalName<T>>(
    object: T | null | undefined,
    signal: S,
    handler: TypedSignalHandler<T, S> | ImmediateHandler<TypedSignalHandler<T, S>>,
    { isAfter = false, isImmediate = false }: UseSignalOptions = {},
): void {
    const handlerRef = useLatestRef(handler as SignalHandler);

    const connect = useCallback(
        (emit: SignalHandler) => {
            if (object == null) {
                return;
            }

            let isConnected = true;

            const callHandler: SignalHandler = (...args) =>
                dispatchEvent(() => (isMutatingTree() ? emit(...args) : handlerRef.current(...args)));

            const callHandlerLater: SignalHandler = (...args) => {
                queueMicrotask(() => {
                    if (isConnected) {
                        callHandler(...args);
                    }
                });
            };

            /* TODO: Call the handler of a list row's notification later, so that it can change the list. Connect
             * `callHandler` itself once GTKX requires a GTK release in which such a handler can change the list, or
             * requires Glitter.
             * https://github.com/gtkx-org/gtkx/issues/4207
             */
            const listener = isRowNotification(object, signal) ? callHandlerLater : callHandler;

            const disconnect = (): void => {
                isConnected = false;
                offSignal(object, signal, listener);
            };

            onSignal(object, signal, listener, isAfter);

            try {
                if (isImmediate) {
                    callHandler();
                }
            } catch (error) {
                disconnect();
                throw error;
            }

            return disconnect;
        },
        [object, signal, isAfter, isImmediate, handlerRef],
    );

    useConnection(connect, handler as SignalHandler);
}

export { useSignal };
