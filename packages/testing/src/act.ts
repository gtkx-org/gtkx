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
type ActOutcome<T> = PromiseSettledResult<T> | Promise<PromiseSettledResult<T>>;
type Step = () => unknown;
type ActEnvironment = { isActing: boolean };

const FLUSH_TURNS = 10;
const MAX_SUSPENSIONS = 1000;
const environments: Set<ActEnvironment> = new Set();
let isAmbientActEnvironment: boolean | undefined;
let lastScope: Promise<void> = Promise.resolve();
let lastFlush: Promise<void> = Promise.resolve();
const uncaughtErrors: WeakSet<object> = new WeakSet();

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

const rethrowUncaught = (reason: unknown): never => {
    if (typeof reason === "object" && reason !== null) {
        uncaughtErrors.add(reason);
    }

    throw reason;
};

const isUncaughtError = (reason: unknown): boolean =>
    typeof reason === "object" && reason !== null && uncaughtErrors.has(reason);

const unwrap = <T>(outcome: PromiseSettledResult<T>): T => {
    if (outcome.status === "rejected") {
        throw outcome.reason;
    }

    return outcome.value;
};

const getIsReactActEnvironment = (): boolean | undefined => globalThis.IS_REACT_ACT_ENVIRONMENT;

const setIsReactActEnvironment = (isActEnvironment: boolean | undefined): void => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", isActEnvironment);
};

const applyActEnvironment = (): void => {
    setIsReactActEnvironment(
        environments.size === 0 ? isAmbientActEnvironment : environments.values().some(({ isActing }) => isActing),
    );
};

const enterActEnvironment = (isActing: boolean): (() => void) => {
    const environment: ActEnvironment = { isActing };

    if (environments.size === 0) {
        isAmbientActEnvironment = getIsReactActEnvironment();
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

const finishSuspendedRenders = async (): Promise<void> => {
    for (let suspension = 0; suspension < MAX_SUSPENSIONS; suspension += 1) {
        reactAct(() => null).then(
            () => undefined,
            () => undefined,
        );

        await Promise.resolve();
    }
};

const endFlush = async (leave: () => void): Promise<void> => {
    try {
        await finishSuspendedRenders();
        flushSynchronously();
    } finally {
        void settle(flushSynchronously);
        leave();
    }
};

const settleFlush = async <T>(flushed: Promise<T>, leave: () => void): Promise<T> => {
    try {
        const result = await flushed;
        leave();

        return result;
    } catch (reason) {
        lastFlush = nextTurn()
            .then(() => endFlush(leave))
            .then(nextTurn, nextTurn);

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
        /* TODO: Settle the callback inside React's act until act stops leaving its queue installed when the callback
         * throws, which keeps later updates from rendering.
         * https://github.com/react/react/issues/38031
         */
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

const limitFlush = async (flushed: Promise<unknown>, leave: () => void): Promise<void> => {
    const isFlushed = await Promise.race([flushed.then(() => true), nextTurns(FLUSH_TURNS).then(() => false)]);

    if (!isFlushed) {
        await endFlush(leave);
        lastFlush = nextTurn();
    }
};

const runInScope = async (step: Step): Promise<void> => {
    const stepped = Promise.withResolvers<void>();
    const leave = enterActEnvironment(true);
    const flushed = Promise.resolve(reactAct(() => stepped.promise));
    const outcome = await settle(step);
    stepped.resolve();
    await settleFlush(limitFlush(flushed, leave), leave);
    unwrap(outcome);
};

const runInNextScope = (step: Step): Promise<void> => {
    const run = async (): Promise<void> => {
        await lastFlush;
        await runInScope(step);
    };

    lastScope = lastScope.then(run, run);

    return lastScope;
};

const runStepsInAct = (steps: Iterable<Step>): Promise<void> =>
    runWithActEnvironment(false, async () => {
        for (const step of steps) {
            await runInNextScope(step);
            await runInNextScope(() => delay(0));
        }

        await runInNextScope(scheduleNextFrames);
    });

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
