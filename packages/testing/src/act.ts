import { once } from "@gtkx/utils";
import { act as reactAct } from "react";
import { scheduleNextFrames } from "./frame-sync.js";
import { delay, nextTurn } from "./timers.js";

declare global {
    var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

/** Work run inside the act environment, either synchronous or asynchronous. */
type ActCallback<T> = () => T | PromiseLike<T>;
/** Runs a callback inside React's act environment and settles with its result once updates flush. */
type ActImplementation = <T>(callback: ActCallback<T>) => PromiseLike<T>;

/** A callback's settled result, either directly or once its returned promise settles. */
type ActOutcome<T> = PromiseSettledResult<T> | Promise<PromiseSettledResult<T>>;

/** One input event of a helper, or a part of one. */
type Step = () => unknown;

/** A call that needs React's act environment on, because it runs act, or off, because it waits. */
type ActEnvironment = { isActing: boolean };

/** How many turns of the event loop an act scope of a helper flushes for while the app goes on setting state. */
const FLUSH_TURNS = 10;

const environments: Set<ActEnvironment> = new Set();
let ambientEnvironment: boolean | undefined;
let lastScope: Promise<void> = Promise.resolve();
let lastFlush: Promise<void> = Promise.resolve();

const isThenable = <T>(value: unknown): value is PromiseLike<T> =>
    value !== null && typeof value === "object" && typeof (value as PromiseLike<T>).then === "function";

const settleAsync = async <T>(result: PromiseLike<T>): Promise<PromiseSettledResult<T>> => {
    try {
        return { status: "fulfilled", value: await result };
    } catch (reason) {
        return { status: "rejected", reason };
    }
};

const settle = <T>(callback: ActCallback<T>): ActOutcome<T> => {
    try {
        const result = callback();

        return isThenable<T>(result) ? settleAsync(result) : { status: "fulfilled", value: result };
    } catch (reason) {
        return { status: "rejected", reason };
    }
};

const uncaughtErrors: WeakSet<object> = new WeakSet();

const rethrowUncaught = (reason: unknown): never => {
    if (typeof reason === "object" && reason !== null) {
        uncaughtErrors.add(reason);
    }

    throw reason;
};

/**
 * Whether an act scope rejected with this value because React collected it as an uncaught error, such as a render
 * or commit error no error boundary caught, rather than because the act callback threw it. Outside act, React
 * passes such errors to the root's `onUncaughtError`; several collected together arrive as one `AggregateError`.
 */
const isUncaughtError = (reason: unknown): boolean =>
    typeof reason === "object" && reason !== null && uncaughtErrors.has(reason);

const unwrap = <T>(outcome: PromiseSettledResult<T>): T => {
    if (outcome.status === "rejected") {
        throw outcome.reason;
    }

    return outcome.value;
};

const getIsReactActEnvironment = (): boolean | undefined => globalThis.IS_REACT_ACT_ENVIRONMENT;

const setIsReactActEnvironment = (value: boolean | undefined): void => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", value);
};

const applyActEnvironment = (): void => {
    setIsReactActEnvironment(
        environments.size === 0 ? ambientEnvironment : environments.values().some(({ isActing }) => isActing),
    );
};

/**
 * Turns React's act environment on or off until the returned function is called. Calls can overlap and end in any
 * order: the environment is on while one of them acts, and is what it was before the first once the last one ends.
 */
const enterActEnvironment = (isActing: boolean): (() => void) => {
    const environment: ActEnvironment = { isActing };

    if (environments.size === 0) {
        ambientEnvironment = getIsReactActEnvironment();
    }

    environments.add(environment);
    applyActEnvironment();

    return once(() => {
        environments.delete(environment);
        applyActEnvironment();
    });
};

const runWithActEnvironment = async <T>(isActing: boolean, fn: () => T | PromiseLike<T>): Promise<T> => {
    const leave = enterActEnvironment(isActing);

    try {
        return await fn();
    } finally {
        leave();
    }
};

const nextTurns = async (count: number): Promise<void> => {
    for (let turn = 0; turn < count; turn += 1) {
        await nextTurn();
    }
};

const flushSynchronously = (): void => {
    void reactAct(() => undefined);
};

/**
 * Ends a flush that React goes on with, as it flushes until a turn of the event loop queues nothing. A synchronous act
 * call flushes once more and removes the queue, which ends React's flush in the next turn. When React has collected
 * errors, that call throws them and leaves the queue to a second one.
 */
const endFlush = (leave: () => void): Promise<void> => {
    try {
        flushSynchronously();
    } finally {
        void settle(flushSynchronously);
        leave();
    }

    return nextTurn();
};

/**
 * Settles as the flush of an act scope does. React rejects with an uncaught error while it still flushes, which would
 * take the updates and errors of the next scope, so that scope waits until the flush has ended. The error does not
 * wait: it has to reach the caller before the application quits because React unmounted it.
 */
const settleFlush = async <T>(flushed: Promise<T>, leave: () => void): Promise<T> => {
    try {
        const result = await flushed;
        leave();

        return result;
    } catch (reason) {
        lastFlush = nextTurn()
            .then(() => endFlush(leave))
            .catch(nextTurn);

        return rethrowUncaught(reason);
    }
};

/**
 * Runs a callback inside React's act environment, flushing pending state
 * updates and effects, and resolves once the work has settled.
 *
 * React holds back every other update until the call ends, so await it. React
 * warns about an asynchronous callback whose call is not awaited.
 *
 * @param callback Work to run within the act environment.
 * @returns A promise that resolves with the callback's result after updates flush.
 */
const act: ActImplementation = <T>(callback: ActCallback<T>): PromiseLike<T> => {
    const attempt: { outcome?: ActOutcome<T> } = {};
    const leave = enterActEnvironment(true);
    let scope: PromiseLike<PromiseSettledResult<T>>;

    try {
        // React's act leaves its queue installed when the callback throws, so later updates never render: https://github.com/react/react/issues/38031
        scope = reactAct(() => {
            attempt.outcome = settle(callback);

            return attempt.outcome;
        });
    } finally {
        if (!(attempt.outcome instanceof Promise)) {
            leave();
        }
    }

    const flush = once(async () => {
        const flushed = new Promise<PromiseSettledResult<T>>((resolve, reject) => {
            scope.then(resolve, reject);
        });

        return unwrap(
            await settleFlush(flushed, attempt.outcome instanceof Promise ? leave : enterActEnvironment(true)),
        );
    });

    if (attempt.outcome instanceof Promise) {
        void nextTurn().then(() => {
            void flush();
        });
    } else if (attempt.outcome?.status === "rejected") {
        throw attempt.outcome.reason;
    }

    return {
        then: (onFulfilled, onRejected) => flush().then(onFulfilled, onRejected),
    };
};

/** Waits for the flush of a helper's act scope, and ends it when the app goes on setting state. */
const limitFlush = async (flushed: Promise<unknown>, leave: () => void): Promise<void> => {
    const isFlushed = await Promise.race([flushed.then(() => true), nextTurns(FLUSH_TURNS).then(() => false)]);

    if (!isFlushed) {
        lastFlush = endFlush(leave);
    }
};

/** Runs a step in an act scope of its own, which commits the state it set. */
const runInScope = async (step: Step): Promise<void> => {
    const stepped = Promise.withResolvers<void>();
    const leave = enterActEnvironment(true);
    const flushed = Promise.resolve(reactAct(() => stepped.promise));
    const outcome = await settle(step);
    stepped.resolve();
    await settleFlush(limitFlush(flushed, leave), leave);
    unwrap(outcome);
};

/** Runs a step once the scopes opened before it have ended, because React supports no overlapping act scopes. */
const runInNextScope = (step: Step): Promise<void> => {
    const run = async (): Promise<void> => {
        await lastFlush;
        await runInScope(step);
    };

    lastScope = lastScope.then(run, run);

    return lastScope;
};

/**
 * Runs the steps in turn, committing the state each one set before the next one runs, as React does between two input
 * events, then waits for the frame that lays out what they committed. The turn of the event loop after a step runs the
 * timers its handlers started without a delay and the sources GTK queued, and commits what they set. It has a scope of
 * its own, because an error React collected in the step has to reach the caller before that turn, in which the
 * application can quit. Work that goes on setting state is left to continue after a few of its updates.
 */
const runStepsInAct = (steps: Iterable<Step>): Promise<void> =>
    runWithActEnvironment(false, async () => {
        for (const step of steps) {
            await runInNextScope(step);
            await runInNextScope(() => delay(0));
        }

        await runInNextScope(scheduleNextFrames);
    });

/** Runs a single step as {@link runStepsInAct} does. */
const runInAct = (step: Step): Promise<void> => runStepsInAct([step]);

export {
    act,
    getIsReactActEnvironment,
    isUncaughtError,
    runWithActEnvironment,
    runInAct,
    runStepsInAct,
    setIsReactActEnvironment,
    type Step,
};
