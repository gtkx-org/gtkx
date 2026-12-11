import {
    connectSignalByName,
    disconnectSignal,
    findSignalListener,
    type SignalHandler,
    type SignalHandlerFor,
    type SignalName,
    trackSignalListener,
} from "./signal.js";

/** The arguments a handler of signal `K` on `T` receives, as a tuple. */
type SignalArguments<T, K extends string> =
    SignalHandlerFor<T, K> extends (...args: infer TArgs) => unknown ? TArgs : never;

/** Options for {@link once}. */
type OnceOptions = {
    /** Stops waiting when it aborts: the promise rejects with its `reason` and the handler is disconnected. */
    signal?: AbortSignal | undefined;
};

/**
 * Connects a handler to a signal and tracks it so it can later be removed with
 * {@link offSignal}. The handler is disconnected once the object's JavaScript object is garbage-collected.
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

/**
 * Waits for the next emission of a signal, as Node's `events.once` waits for the next event. The promise resolves with
 * the arguments a handler of the signal receives, as a tuple, and its handler disconnects itself before it resolves. A
 * detailed name such as `notify::title` waits for that detail only.
 *
 * The handler returns nothing, so for a signal whose handlers return a value it answers as any handler returning
 * `undefined` does, such as `false` for a boolean. Answer such a signal with a handler connected through `connect`.
 *
 * A pending promise keeps neither the object nor the process alive: when the object is finalized first, the promise
 * never settles and is collected with it, and a helper process must hold itself open with {@link keepAlive} while it
 * waits.
 *
 * @param instance The object emitting the signal.
 * @param name The signal name, optionally with a `::detail` suffix.
 * @param options The `AbortSignal` that stops waiting.
 * @returns A promise of the emission's arguments. It rejects with the `AbortSignal`'s `reason` when that aborts, at once
 * when it already has, and with a `TypeError` when the object has no such signal.
 */
function once<T extends object, K extends SignalName<NoInfer<T>>>(
    instance: T,
    name: K,
    options: OnceOptions = {},
): Promise<SignalArguments<NoInfer<T>, K>> {
    const { signal } = options;
    const { promise, resolve, reject } = Promise.withResolvers<SignalArguments<NoInfer<T>, K>>();
    const receiver = new WeakRef(instance);
    let handlerId = 0n;
    const disconnect = (): void => {
        const emitter = receiver.deref();

        if (emitter !== undefined) {
            disconnectSignal(emitter, handlerId);
        }
    };
    const abort = (): void => {
        disconnect();
        reject(signal?.reason);
    };

    try {
        signal?.throwIfAborted();
        handlerId = connectSignalByName(instance, name, (...args: unknown[]) => {
            disconnect();
            signal?.removeEventListener("abort", abort);
            resolve(args as SignalArguments<NoInfer<T>, K>);
        });
        signal?.addEventListener("abort", abort, { once: true });
    } catch (error) {
        reject(error);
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
