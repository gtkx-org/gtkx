import type * as GObject from "@gtkx/gi/gobject";
import type { ErrorInfo, FunctionComponent } from "react";
import type { Fiber } from "react-reconciler";
import { propertyWriteError } from "@gtkx/runtime/internal";
import type { AnyNode } from "./node.js";
import { getPropertyName } from "./metadata.js";
import { isRendering } from "./signals.js";

type UncaughtErrorHandler = (error: unknown, errorInfo: ErrorInfo) => void;
type FailedWrite = { error: unknown; object: GObject.Object; name: string; value: unknown };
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

const getFiber = (node: AnyNode): Fiber | null => fibers.get(node) ?? null;

const setFiber = (node: AnyNode, fiber: Fiber | null): void => {
    fibers.set(node, fiber);
};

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

const getComponentTrace = ({ componentStack }: ErrorInfo): string =>
    componentStack ? `\nThe error occurred in:${componentStack}` : "";

const rethrowUncaughtError = (error: unknown, errorInfo: ErrorInfo): void => {
    if (error instanceof Error) {
        error.stack = `${error.stack ?? ""}${getComponentTrace(errorInfo)}`;
    }

    queueMicrotask(() => {
        throw error;
    });
};

const setUncaughtErrorHandler = (container: object, handler: UncaughtErrorHandler): void => {
    uncaughtErrorHandlers.set(container, handler);
};

const reportKeptErrors = (): void => {
    for (const [node, { reported, errorInfo, handler }] of keptErrors) {
        keptErrors.delete(node);
        handler(reported, errorInfo);
    }
};

const settleCommit = (container: object | null, work: () => void): void => {
    settling.handler = (container && uncaughtErrorHandlers.get(container)) ?? rethrowUncaughtError;

    try {
        work();
    } finally {
        settling.handler = null;
    }

    if (keptErrors.size > 0) {
        queueMicrotask(reportKeptErrors);
    }
};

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

const reportedError = (error: unknown): unknown => {
    const { failedWrite } = settling;

    if (failedWrite === null || failedWrite.error !== error) {
        return error;
    }

    const { object, name, value } = failedWrite;

    return propertyWriteError(object, getPropertyName(object, name) ?? name, value, error);
};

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

const throwKeptError = (node: AnyNode): void => {
    const kept = keptErrors.get(node);

    if (kept !== undefined) {
        keptErrors.delete(node);
        throw kept.error;
    }
};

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

const placeMounting = (node: AnyNode, place: () => void): boolean => {
    mounting.isInserting = true;

    try {
        return keepPlacementError(node, place);
    } finally {
        mounting.isInserting = false;
    }
};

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
