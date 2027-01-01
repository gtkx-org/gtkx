import { isError } from "./callback-error.js";
import {
    connectSignalByName,
    disconnectSignal,
    findSignalListener,
    holdReceiver,
    type SignalHandler,
    type TypedSignalHandler,
    type SignalHandlerId,
    type SignalName,
    trackSignalListener,
} from "./signal.js";

/** The arguments a handler of signal `K` on `T` receives, as a tuple. */
type SignalArguments<T, K extends string> =
    TypedSignalHandler<T, K> extends (...args: infer TArgs extends unknown[]) => unknown ? TArgs : never;

/** Options for {@link once} waiting for signal `K` on `T`. */
type OnceOptions<T, K extends string> = {
    /** Stops waiting when it aborts: the promise rejects with its `reason` and the handlers are disconnected. */
    signal?: AbortSignal | undefined;
    /**
     * Called with each emission's arguments: the promise resolves with the first emission it returns `true` for, and
     * rejects with what it throws. It runs inside the handler, so it sees every emission, including several in one turn
     * that a loop awaiting `once` again would miss.
     */
    filter?: ((...args: SignalArguments<T, K>) => boolean) | undefined;
    /**
     * Another signal of the object, such as `load-failed` beside `load-changed`. When it is emitted first, the promise
     * rejects with the first `GLib.Error` among its arguments, or with an `Error` whose `cause` holds its arguments when
     * none is one.
     */
    rejectOn?: SignalName<T> | undefined;
};

/**
 * Connects a handler to a signal and tracks it so it can later be removed with
 * {@link offSignal}. The handler is disconnected once the object's JavaScript object is garbage-collected. It reads the
 * `AsyncLocalStorage` values of each emission, while a callback passed to a library function reads those of that call.
 *
 * @param instance The object emitting the signal.
 * @param signal The signal name to connect to.
 * @param handler The callback invoked on each emission.
 * @param isAfter When true, run the handler after the default handler.
 */
function onSignal(instance: object, signal: string, handler: SignalHandler, isAfter?: boolean): void {
    const handlerId = connectSignalByName(instance, signal, handler, isAfter);
    trackSignalListener(instance, handlerId, handler);
}

/**
 * Connects a handler that runs at most once, disconnecting itself after the first
 * emission.
 *
 * @param instance The object emitting the signal.
 * @param signal The signal name to connect to.
 * @param handler The callback invoked on the first emission.
 * @param isAfter When true, run the handler after the default handler.
 */
function onceSignal(instance: object, signal: string, handler: SignalHandler, isAfter?: boolean): void {
    let handlerId = 0n;

    const wrapped: SignalHandler = (...args) => {
        disconnectSignal(instance, handlerId);

        return handler(...args);
    };

    handlerId = connectSignalByName(instance, signal, wrapped, isAfter);
    trackSignalListener(instance, handlerId, handler);
}

const acceptingHandler =
    <TArgs extends unknown[]>(
        filter: ((...args: TArgs) => boolean) | undefined,
        accept: (args: TArgs) => void,
        fail: (error: unknown) => void,
    ) =>
    (...args: unknown[]): void => {
        const emission = args as TArgs;

        try {
            if (filter === undefined || filter(...emission)) {
                accept(emission);
            }
        } catch (error) {
            fail(error);
        }
    };

/**
 * Waits for the next emission of a signal, as Node's `events.once` waits for the next event. The promise resolves with
 * the arguments a handler of the signal receives, as a tuple, and the handlers `once` connected disconnect before it
 * settles. A detailed name such as `notify::title` waits for that detail only, and a `filter` for the first emission it
 * accepts.
 *
 * Node's `events.once` also rejects when the emitter emits `error`. GObject has no such convention, so name the signal
 * that reports failure in `rejectOn`.
 *
 * The handlers return nothing, so for a signal whose handlers return a value they answer as any handler returning
 * `undefined` does, such as `false` for a boolean. Answer such a signal with a handler connected through `connect` after
 * calling `once`, because a handler that ends the emission keeps the handlers connected after it from running.
 *
 * A pending promise keeps the object alive until it settles or the `AbortSignal` aborts. Pass a `signal` when the wait
 * can end without an emission, because the object then stays in memory otherwise. Disposing the object, as destroying a
 * window does, disconnects the handlers, so the promise then never settles and no longer keeps the object.
 *
 * A pending promise does not keep the process alive: a helper process must hold itself open with {@link keepAlive}
 * while it waits.
 *
 * @example
 * ```ts
 * // WebKit shows its error page unless a `load-failed` handler connected after this call returns `true`.
 * view.loadHtml(html, "about:blank");
 * await once(view, "load-changed", {
 *     filter: (event) => event === WebKit.LoadEvent.FINISHED,
 *     rejectOn: "load-failed",
 * });
 * ```
 * @param instance The object emitting the signal.
 * @param name The signal name, optionally with a `::detail` suffix.
 * @param options The `AbortSignal` that stops waiting, the filter, and the signal that rejects.
 * @returns A promise of the accepted emission's arguments. It rejects as `rejectOn` describes, with what `filter`
 * throws, with the `AbortSignal`'s `reason` when that aborts or already has, and with a `TypeError` when the object has
 * no such signal.
 */
function once<T extends object, K extends SignalName<NoInfer<T>>>(
    instance: T,
    name: K,
    options: OnceOptions<NoInfer<T>, K> = {},
): Promise<SignalArguments<NoInfer<T>, K>> {
    const { signal, filter, rejectOn } = options;
    const { promise, resolve, reject } = Promise.withResolvers<SignalArguments<NoInfer<T>, K>>();
    const receiver = new WeakRef(instance);
    const handlerIds: SignalHandlerId[] = [];

    const settle = (): void => {
        const emitter = receiver.deref();

        if (emitter !== undefined) {
            for (const handlerId of handlerIds) {
                disconnectSignal(emitter, handlerId);
            }
        }

        signal?.removeEventListener("abort", abort);
    };

    const fail = (error: unknown): void => {
        settle();
        reject(error);
    };

    const abort = (): void => {
        fail(signal?.reason);
    };

    const accept = (emission: SignalArguments<NoInfer<T>, K>): void => {
        settle();
        resolve(emission);
    };

    try {
        signal?.throwIfAborted();
        const handlerId = connectSignalByName(instance, name, acceptingHandler(filter, accept, fail));
        holdReceiver(instance, handlerId);
        handlerIds.push(handlerId);

        if (rejectOn !== undefined) {
            handlerIds.push(
                connectSignalByName(instance, rejectOn, (...args: unknown[]) => {
                    fail(args.find(isError) ?? new Error(`${rejectOn} was emitted first`, { cause: args }));
                }),
            );
        }

        signal?.addEventListener("abort", abort, { once: true });
    } catch (error) {
        fail(error);
    }

    return promise;
}

/**
 * Disconnects a handler previously connected with {@link onSignal} or
 * {@link onceSignal}. Does nothing if the handler is not currently connected.
 *
 * @param instance The object the handler was connected to.
 * @param signal The signal name the handler was connected to.
 * @param handler The handler to disconnect.
 */
function offSignal(instance: object, signal: string, handler: SignalHandler): void {
    const handlerId = findSignalListener(instance, signal, handler);

    if (handlerId === undefined) {
        return;
    }

    disconnectSignal(instance, handlerId);
}

export { once, type OnceOptions, onSignal, onceSignal, offSignal, type SignalArguments };
