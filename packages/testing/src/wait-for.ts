import type * as Gtk from "@gtkx/gi/gtk";
import { createLogger, type Logger } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";
import type { WaitForOptions } from "./types.js";
import { runWithActEnvironment } from "./act.js";
import { getConfig } from "./config.js";
import { timeoutError } from "./errors.js";
import { isMissingError } from "./missing-error.js";
import { advanceFakeClock, cancelTimeout, delay, scheduleTimeout } from "./timers.js";
import { requireWidget } from "./widget-target.js";
import { isWidgetRooted } from "./window-state.js";

type PollResult<T> = { status: "resolved"; value: T } | { status: "timedout"; lastError: Error | null };
/** Widgets watched for removal; null counts as already removed. */
type RemovalTarget = Gtk.Accessible | Gtk.Accessible[] | null;
/** The widgets to watch for removal, or a function re-read on every poll to locate them. */
type ElementOrCallback = Gtk.Accessible | Gtk.Accessible[] | (() => RemovalTarget);

const DEFAULT_INTERVAL = 50;
const log: Logger = createLogger("testing");
const DEADLINE: unique symbol = Symbol("gtkx.waitForDeadline");

const copyStackTrace = (target: Error, source: Error): void => {
    const { stack } = source;

    if (stack === undefined) {
        return;
    }

    const index = stack.indexOf(source.message);

    if (index === -1) {
        target.stack = stack;

        return;
    }

    target.stack = stack.slice(0, index) + target.message + stack.slice(index + source.message.length);
};

const pollUntilSuccess = async <T>(
    callback: () => T | Promise<T>,
    timeout: number,
    interval: number,
): Promise<PollResult<T>> => {
    let lastError: Error | null = null;
    let isPastDeadline = false;
    const deadline = Promise.withResolvers<typeof DEADLINE>();

    const timer = scheduleTimeout(() => {
        deadline.resolve(DEADLINE);
    }, timeout);

    try {
        for (;;) {
            try {
                const result = await Promise.race([callback(), deadline.promise]);

                return result === DEADLINE ? { status: "timedout", lastError } : { status: "resolved", value: result };
            } catch (error) {
                lastError = error as Error;
            }

            if (isPastDeadline) {
                return { status: "timedout", lastError };
            }

            await advanceFakeClock(interval);
            isPastDeadline = (await Promise.race([delay(interval), deadline.promise])) === DEADLINE;
        }
    } finally {
        cancelTimeout(timer);
    }
};

const buildTimeoutError = (
    timeout: number,
    lastError: Error | null,
    stackTraceError: Error,
    onTimeout: ((error: Error) => Error) | undefined,
): Error => {
    const error = lastError ?? timeoutError(timeout);
    const finalError = onTimeout ? onTimeout(error) : error;
    copyStackTrace(finalError, stackTraceError);

    return finalError;
};

/**
 * Calls a callback until it returns, or its promise resolves, without throwing, waiting the
 * interval between calls. When the timeout elapses the callback gets a final call, unless a
 * promise it returned is still pending, which rejects the wait. A call that returns after the
 * timeout, such as a slow query, still resolves the wait.
 *
 * Under fake timers, each wait between two calls advances the fake clock by the interval and then lasts the same
 * interval in real time, so both JavaScript timers and GLib timeouts, which keep the real clock, run meanwhile.
 *
 * @param callback The assertion or query to retry; its resolved value is returned.
 * @param options Optional timeout, interval, and timeout error customization.
 * @returns The value of the first call that succeeds.
 * @throws The error of the last failed call, such as an assertion error with its expected and
 * actual values, or a timeout error when no call has settled. `onTimeout` can replace it.
 */
const waitFor = <T>(callback: () => T | Promise<T>, options?: WaitForOptions): Promise<T> => {
    const stackTraceError = options?.stackTraceError ?? new Error("STACK_TRACE_MESSAGE");

    return runWithActEnvironment(false, async () => {
        const config = getConfig();
        const { timeout = config.asyncUtilTimeout, interval = DEFAULT_INTERVAL, onTimeout } = options ?? {};
        const result = await pollUntilSuccess(callback, timeout, interval);

        if (result.status === "resolved") {
            await delay(0);

            return result.value;
        }

        throw buildTimeoutError(timeout, result.lastError, stackTraceError, onTimeout);
    });
};

const getTarget = (elementOrCallback: ElementOrCallback): RemovalTarget =>
    typeof elementOrCallback === "function" ? elementOrCallback() : elementOrCallback;

const hasNoRoot = (widget: Gtk.Widget): boolean => widget.getRoot() === null;
const isWidgetRemoved = (widget: Gtk.Widget): boolean => !isWidgetRooted(widget);

const isTargetRemoved = (target: RemovalTarget, isRemoved: (widget: Gtk.Widget) => boolean): boolean => {
    if (target === null) {
        return true;
    }

    return [target].flat().every((accessible) => isRemoved(requireWidget(accessible)));
};

const assertPresent = (target: RemovalTarget): void => {
    if (!isTargetRemoved(target, isWidgetRemoved)) {
        return;
    }

    if (future.v3ClosedWindowErrors || isTargetRemoved(target, hasNoRoot)) {
        throw new Error(
            "Element already removed: waitForElementToBeRemoved requires the element to be present initially",
        );
    }

    log.warn(
        "waitForElementToBeRemoved was called for a window or dialog that had already closed. Start the wait before " +
            "it closes. GTKX 3 will throw here; set future.v3ClosedWindowErrors to throw now.",
    );
};

const isGone = (elementOrCallback: ElementOrCallback): boolean => {
    try {
        return isTargetRemoved(getTarget(elementOrCallback), isWidgetRemoved);
    } catch (error) {
        if (isMissingError(error)) {
            return true;
        }

        throw error;
    }
};

/**
 * Waits until the given widgets have left the tree: until each has no window, or its window has closed. A window that is
 * only hidden is still there. A callback's widgets have left once it returns `null` or an empty array, or once its
 * `getBy` or `getAllBy` query finds nothing.
 *
 * A call for a window that has already closed resolves. Under `future.v3ClosedWindowErrors` it rejects, as a call for any
 * other widget that is already gone does.
 *
 * @param elementOrCallback The widget, array of widgets, or a function
 * returning them to observe for removal.
 * @param options Optional timeout and interval settings.
 * @throws When the widgets are already gone, or are still there when the timeout elapses.
 */
const waitForElementToBeRemoved = async (
    elementOrCallback: ElementOrCallback,
    options?: WaitForOptions,
): Promise<void> => {
    const stackTraceError = new Error("STACK_TRACE_MESSAGE");

    assertPresent(getTarget(elementOrCallback));

    await waitFor(
        () => {
            if (!isGone(elementOrCallback)) {
                throw new Error("Element not yet removed");
            }
        },
        { ...options, stackTraceError },
    );
};

export { waitFor, waitForElementToBeRemoved };
