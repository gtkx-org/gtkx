import type { ErrorInfo, FunctionComponent } from "react";
import type * as GObject from "@gtkx/gi/gobject";
import type { Fiber } from "react-reconciler";
import { propertyWriteError } from "@gtkx/runtime/internal";
import type { AnyNode } from "./node.js";
import { getPropertyName } from "./metadata.js";
import { isRendering } from "./signals.js";

type UncaughtErrorHandler = (error: unknown, errorInfo: ErrorInfo) => void;

type FailedWrite = { error: unknown; object: GObject.Object; name: string; value: unknown };

/** An error end-of-commit work raised, and the one that reports it to `handler` when React does not throw it. */
type KeptError = { error: unknown; reported: unknown; errorInfo: ErrorInfo; handler: UncaughtErrorHandler };

const uncaughtErrorHandlers: WeakMap<object, UncaughtErrorHandler> = new WeakMap();
const keptErrors: Map<AnyNode, KeptError> = new Map();
const placementErrors: WeakMap<AnyNode, unknown> = new WeakMap();
const fibers: WeakMap<AnyNode, Fiber | null> = new WeakMap();
const mounting = { isInserting: false };
const settling: { handler: UncaughtErrorHandler | null; failedWrite: FailedWrite | null } = {
    handler: null,
    failedWrite: null,
};

/** The fiber React keeps for `node`, or `null` for the node of a container that no element created. */
const getFiber = (node: AnyNode): Fiber | null => fibers.get(node) ?? null;

/** Records `fiber` as the one React keeps for `node`, so the report of an error kept for `node` lists its components. */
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
 * error boundary caught. Its `stack` then also lists the components it came from.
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
    for (const [node, { reported, errorInfo, handler }] of keptErrors) {
        keptErrors.delete(node);
        handler(reported, errorInfo);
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
 * Runs `write`, which sets the prop `name` of `object` to `value`. An error it throws propagates as it is, and
 * {@link runCommitWork} identifies the prop in the report of one it keeps.
 */
const runPropWrite = <T>(object: GObject.Object, name: string, value: unknown, write: () => T): T => {
    try {
        return write();
    } catch (error) {
        if (settling.handler !== null && settling.failedWrite?.error !== error) {
            settling.failedWrite = { error, object, name, value };
        }

        throw error;
    }
};

/** The error that reports `error`, with the prop's name when a write of {@link runPropWrite} raised it. */
const reportedError = (error: unknown): unknown => {
    const { failedWrite } = settling;

    if (failedWrite === null || failedWrite.error !== error) {
        return error;
    }

    const { object, name, value } = failedWrite;

    return propertyWriteError(object, getPropertyName(object, name) ?? name, value, error);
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
            const errorInfo = { componentStack: getComponentStack(node) };
            keptErrors.set(node, { error, reported: reportedError(error), errorInfo, handler });
        }
    } finally {
        settling.failedWrite = null;
    }
};

/** Throws the error kept for `node`, which React mounts in this commit, so React passes it to the nearest error boundary. */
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

/** Throws the error kept placing `node`, so React passes it to the error boundary nearest to `node`. */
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
    runPropWrite,
    setFiber,
    setUncaughtErrorHandler,
    settleCommit,
    throwKeptError,
    throwPlacementError,
};
