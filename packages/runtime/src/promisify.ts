import { normalizeError } from "@gtkx/utils";
import { bind } from "./bind.js";
import { objectT, voidT } from "./descriptors.js";
import { holdEventLoop } from "./keep-alive.js";
import type { ExternalObject, Handle } from "./native.js";
import { setHandle } from "./registry.js";

/**
 * Extracts the value of a completed asynchronous operation from its `GAsyncResult`, throwing when
 * the operation failed.
 */
type FinishResult<R extends object, T> = (result: R) => T;

type Settlement<R extends object, T> = {
    finish: FinishResult<R, T>;
    creationStack: Error | undefined;
    signal: AbortSignal | undefined;
    resolve: (value: T) => void;
    reject: (reason: unknown) => void;
};

const GIO = "libgio-2.0.so.0";
const gCancellableNew = bind(GIO, "g_cancellable_new", [], objectT("full"));
const gCancellableCancel = bind(GIO, "g_cancellable_cancel", [objectT("borrowed")], voidT);

/** A finish result with its leading success boolean dropped: bare when one value remains, a tuple otherwise. */
type TrimmedFinish<T> = T extends readonly [boolean, infer Only]
    ? Only
    : T extends readonly [boolean, ...infer Rest]
      ? Rest
      : never;

const attachCreationStack = (error: Error, creationStack: Error | undefined): void => {
    if (creationStack === undefined || error.cause !== undefined || !Object.isExtensible(error)) {
        return;
    }

    error.cause = creationStack;
};

const settle = <R extends object, T>(settlement: Settlement<R, T>, asyncResult: object): void => {
    const { finish, creationStack, signal, resolve, reject } = settlement;

    if (signal?.aborted === true) {
        reject(signal.reason);
    }

    try {
        resolve(finish(asyncResult as R));
    } catch (error) {
        const failure = normalizeError(error);
        attachCreationStack(failure, creationStack);
        reject(failure);
    }
};

/**
 * Wraps a finish function whose result leads with the success boolean of a throwing C call,
 * dropping that boolean: failure already surfaces as a thrown error, so the boolean is always
 * `true`. A single remaining value is handed back bare, several stay a tuple. The finish result
 * must carry at least one value beyond the boolean; a boolean-only finish needs no trimming.
 *
 * @param finish Extracts the boolean-led result from the async result passed to the completion callback.
 * @returns A finish function resolving to the result without its leading boolean.
 */
const trimFinish =
    <R extends object, T extends readonly [boolean, unknown, ...unknown[]]>(
        finish: FinishResult<R, T>,
    ): FinishResult<R, TrimmedFinish<T>> =>
    (result: R): TrimmedFinish<T> => {
        const [, ...rest] = finish(result);

        return (rest.length === 1 ? rest[0] : rest) as TrimmedFinish<T>;
    };

/**
 * A wrapper for a new `GCancellable` that the signal cancels when it aborts, and a function that stops listening to the
 * signal. The wrapper has no class: a call only takes its handle.
 */
const cancellableFor = (signal: AbortSignal): { cancellable: object; detach: () => void } => {
    const handle = gCancellableNew() as ExternalObject<Handle>;
    const cancellable = {};
    const cancel = (): void => {
        gCancellableCancel(handle);
    };
    setHandle(cancellable, handle);
    signal.addEventListener("abort", cancel, { once: true });

    return { cancellable, detach: () => signal.removeEventListener("abort", cancel) };
};

/**
 * Wraps a GIO-style asynchronous function that takes a completion callback into a
 * promise, invoking the finish function to extract the result. Outside production,
 * the call site's stack is captured and attached as the rejection error's cause.
 *
 * The cancellable may be an `AbortSignal`, as `fetch` takes one: the operation runs with a new `GCancellable` that the
 * signal cancels when it aborts. A signal that has already aborted rejects the promise with its `reason` without
 * starting the operation, and one that aborts before the operation completes rejects it with its `reason` once the
 * operation reports back, however it ended.
 *
 * The pending promise holds the Node event loop open, as Node's own promise APIs do, until it
 * settles or {@link quit} runs.
 *
 * @param asyncFn The async function, called with the leading arguments, the cancellable, and a completion callback.
 * @param finish Extracts the result from the async result passed to the completion callback.
 * @param cancellable A `Gio.Cancellable`, an `AbortSignal`, or null/undefined for none.
 * @param leading Arguments passed to `asyncFn` before the cancellable and callback.
 * @returns A promise resolving to the finished result, or rejecting if `finish` throws or the signal aborts.
 */
const promisify = <R extends object, T>(
    asyncFn: (...args: unknown[]) => void,
    finish: FinishResult<R, T>,
    cancellable: AbortSignal | object | null | undefined,
    ...leading: unknown[]
): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        const signal = cancellable instanceof AbortSignal ? cancellable : undefined;
        signal?.throwIfAborted();
        const creationStack =
            process.env.NODE_ENV === "production" ? undefined : new Error("GTKX async operation started here");
        const abortable = signal === undefined ? undefined : cancellableFor(signal);
        const release = holdEventLoop();
        const complete = (_source: object | null, asyncResult: object): void => {
            release();
            abortable?.detach();
            settle({ finish, creationStack, signal, resolve, reject }, asyncResult);
        };

        try {
            asyncFn(...leading, abortable?.cancellable ?? cancellable ?? null, complete);
        } catch (error) {
            release();
            abortable?.detach();
            throw error;
        }
    });

export { type FinishResult, promisify, type TrimmedFinish, trimFinish };
