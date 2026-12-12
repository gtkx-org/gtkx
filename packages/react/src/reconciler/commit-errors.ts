import type { ErrorInfo } from "react";
import type { AnyNode } from "./node.js";

type UncaughtErrorHandler = (error: unknown, errorInfo: ErrorInfo) => void;

type KeptError = { error: unknown; handler: UncaughtErrorHandler };

const uncaughtErrorHandlers: WeakMap<object, UncaughtErrorHandler> = new WeakMap();
const keptErrors: Map<AnyNode, KeptError> = new Map();
const settling: { handler: UncaughtErrorHandler | null } = { handler: null };

/**
 * Rethrows `error` outside React, which is what a root without an `onUncaughtError` of its own does with an error no
 * error boundary caught.
 */
const rethrowUncaughtError = (error: unknown): void => {
    queueMicrotask(() => {
        throw error;
    });
};

/** Sends the errors of commits into `container` that no error boundary can catch to `handler`. */
const setUncaughtErrorHandler = (container: object, handler: UncaughtErrorHandler): void => {
    uncaughtErrorHandlers.set(container, handler);
};

const reportKeptErrors = (): void => {
    for (const [node, { error, handler }] of keptErrors) {
        keptErrors.delete(node);
        handler(error, {});
    }
};

/**
 * Runs `work`, the end-of-commit work of a commit into `container`. An error that the work for a node raises stays with
 * that node rather than ending React's commit: React mounting the node in this commit throws it from `commitMount`,
 * and the container's uncaught error handler receives each error no `commitMount` took once the commit is over.
 */
const settleCommit = (container: object, work: () => void): void => {
    settling.handler = uncaughtErrorHandlers.get(container) ?? rethrowUncaughtError;

    try {
        work();
    } finally {
        settling.handler = null;
    }

    if (keptErrors.size > 0) {
        queueMicrotask(reportKeptErrors);
    }
};

/**
 * Runs `work`, end-of-commit work for `node`. Inside {@link settleCommit}, the first error it throws for `node` is kept
 * for that node and the commit goes on; elsewhere the error propagates.
 */
const runCommitWork = <N extends AnyNode>(node: N, work: (node: N) => void): void => {
    const handler = settling.handler;

    if (handler === null) {
        work(node);

        return;
    }

    try {
        work(node);
    } catch (error) {
        if (!keptErrors.has(node)) {
            keptErrors.set(node, { error, handler });
        }
    }
};

/** Throws the error kept for `node`, which React mounts in this commit, so React hands it to the nearest error boundary. */
const throwKeptError = (node: AnyNode): void => {
    const kept = keptErrors.get(node);

    if (kept !== undefined) {
        keptErrors.delete(node);
        throw kept.error;
    }
};

export { rethrowUncaughtError, runCommitWork, setUncaughtErrorHandler, settleCommit, throwKeptError };
