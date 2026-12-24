import type { ErrorInfo, FunctionComponent } from "react";
import type { Fiber } from "react-reconciler";
import type { AnyNode } from "./node.js";
import { isRendering } from "./signals.js";

type UncaughtErrorHandler = (error: unknown, errorInfo: ErrorInfo) => void;

type KeptError = { error: unknown; errorInfo: ErrorInfo; handler: UncaughtErrorHandler };

const uncaughtErrorHandlers: WeakMap<object, UncaughtErrorHandler> = new WeakMap();
const keptErrors: Map<AnyNode, KeptError> = new Map();
const placementErrors: WeakMap<AnyNode, unknown> = new WeakMap();
const fibers: WeakMap<AnyNode, Fiber | null> = new WeakMap();
const mounting = { isInserting: false };
const settling: { handler: UncaughtErrorHandler | null } = { handler: null };

/** The fiber React keeps for `node`, or `null` for the node of a container that no element created. */
const getFiber = (node: AnyNode): Fiber | null => fibers.get(node) ?? null;

/** Records `fiber` as the one React keeps for `node`, so the report of an error kept for `node` names its components. */
const setFiber = (node: AnyNode, fiber: Fiber | null): void => {
    fibers.set(node, fiber);
};

/** The name a component stack shows for the `type` of a fiber, or `undefined` for a fiber that is no component. */
const getComponentName = (type: unknown): string | undefined => {
    if (typeof type === "string") {
        return type;
    }

    if (typeof type === "function") {
        const { name, displayName } = type as FunctionComponent;

        return name || displayName;
    }

    return typeof type === "object" && type !== null && "render" in type ? getComponentName(type.render) : undefined;
};

/** The element of `node` and the components around it, innermost first, in the format of React's component stacks. */
const getComponentStack = (node: AnyNode): string => {
    let stack = "";

    for (let fiber = getFiber(node); fiber !== null; fiber = fiber.return) {
        const name = getComponentName(fiber.type);

        if (name) {
            stack += `\n    at ${name} (<anonymous>)`;
        }
    }

    return stack;
};

/** What the report of a render error adds after the error's stack to name the components React was working on. */
const getComponentTrace = ({ componentStack }: ErrorInfo): string =>
    componentStack ? `\nThe error occurred in:${componentStack}` : "";

/**
 * Rethrows `error` outside React, which is what a root without an `onUncaughtError` of its own does with an error no
 * error boundary caught. Its `stack` then also names the components it came from.
 */
const rethrowUncaughtError = (error: unknown, errorInfo: ErrorInfo): void => {
    if (error instanceof Error) {
        error.stack = `${error.stack ?? ""}${getComponentTrace(errorInfo)}`;
    }

    queueMicrotask(() => {
        throw error;
    });
};

/** Sends the errors of commits into `container` that no error boundary can catch to `handler`. */
const setUncaughtErrorHandler = (container: object, handler: UncaughtErrorHandler): void => {
    uncaughtErrorHandlers.set(container, handler);
};

const reportKeptErrors = (): void => {
    for (const [node, { error, errorInfo, handler }] of keptErrors) {
        keptErrors.delete(node);
        handler(error, errorInfo);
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
 * for that node, unless placing the node failed already, and the commit goes on; elsewhere the error propagates.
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
        if (!keptErrors.has(node) && !placementErrors.has(node)) {
            keptErrors.set(node, { error, errorInfo: { componentStack: getComponentStack(node) }, handler });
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

/**
 * Runs `place`, which places `node` in its parent. When React is mounting `node`, it does so while it works on an
 * instance or component above, and would look for an error boundary from there upward, past one closer to `node`. An
 * error is then kept for `node`, for {@link throwPlacementError}, and elsewhere it propagates. Returns whether `place`
 * succeeded.
 */
const keepPlacementError = (node: AnyNode, place: () => void): boolean => {
    try {
        place();

        return true;
    } catch (error) {
        if (!isRendering() && !mounting.isInserting) {
            throw error;
        }

        placementErrors.set(node, error);

        return false;
    }
};

/**
 * Runs `place`, which places `node`, an instance React inserts for the first time, or applies the props that waited for
 * that, and keeps its errors.
 */
const placeMounting = (node: AnyNode, place: () => void): void => {
    mounting.isInserting = true;

    try {
        keepPlacementError(node, place);
    } finally {
        mounting.isInserting = false;
    }
};

/** Throws the error kept placing `node`, so React hands it to the error boundary nearest to `node`. */
const throwPlacementError = (node: AnyNode): void => {
    if (placementErrors.has(node)) {
        const error = placementErrors.get(node);
        placementErrors.delete(node);
        throw error;
    }
};

export {
    getComponentTrace,
    getFiber,
    keepPlacementError,
    placeMounting,
    rethrowUncaughtError,
    runCommitWork,
    setFiber,
    setUncaughtErrorHandler,
    settleCommit,
    throwKeptError,
    throwPlacementError,
};
