import type { Component, ErrorInfo, ReactNode, ReactPortal } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import { requestRelaunch } from "@gtkx/runtime/internal";
import { createLogger, type Logger } from "@gtkx/utils";
import { ConcurrentRoot } from "react-reconciler/constants.js";
import { injectIntoDevTools } from "./devtools.js";
import { getComponentTrace, rethrowUncaughtError, setUncaughtErrorHandler } from "./commit-errors.js";
import { reconciler } from "./host-config.js";
import { type Container, destroyDiscardedWindows, RenderRoot } from "./render-root.js";
import { rootElement } from "./root-element.js";
import { flushQueuedNotifies } from "./signals.js";

type OpaqueRoot = { [opaqueRoot]: true };

/** Error info passed to a caught-error callback, with the error boundary that stopped the error. */
type CaughtErrorInfo = ErrorInfo & {
    /** The error boundary that caught the error, or `null` when that boundary is not a class component. */
    errorBoundary?: Component<unknown> | null | undefined;
};

/** Options for {@link createRoot}, mirroring the options React DOM's own `createRoot` takes. */
type RootOptions = {
    /**
     * Called for an error no error boundary caught while React rendered or committed the tree, including one from a
     * write to an element already on screen that GTKX makes once the commit is in place. When such a write sets a
     * prop, the error identifies the element and the prop, and one the write raised without them is its `cause`.
     * The error is rethrown when this is omitted, with the component stack at the end of its `stack`.
     */
    onUncaughtError?: ((error: unknown, errorInfo: ErrorInfo) => void) | undefined;
    /**
     * Called for a render error an error boundary caught; the error is logged with its component stack when this is
     * omitted.
     */
    onCaughtError?: ((error: unknown, errorInfo: CaughtErrorInfo) => void) | undefined;
    /**
     * Called for a render error React recovered from by rendering again; the error is logged with its component
     * stack when this is omitted.
     */
    onRecoverableError?: ((error: unknown, errorInfo: ErrorInfo) => void) | undefined;
    /** Prefix `useId` puts in front of every identifier it generates under this root. */
    identifierPrefix?: string | undefined;
};

/** The object {@link createRoot} returns: it renders an element tree into a container and can tear it down. */
type Root = {
    /**
     * Mounts an element tree into the container, or updates the tree already mounted there. Rendering `null` unmounts
     * the container instead.
     */
    render: (element: ReactNode) => void;
    /**
     * Unmounts the rendered tree and runs its effect cleanups. An application in the tree loses its windows, so it
     * ends unless something holds it. Other roots stay mounted.
     */
    unmount: () => void;
};

declare const opaqueRoot: unique symbol;
const log: Logger = createLogger("react");
const activeRoots: Set<OpaqueRoot> = new Set();
const quitListeners: Set<() => void> = new Set();
let hasRendered = false;

const logCaughtRenderError = (error: unknown, errorInfo: ErrorInfo): void => {
    log.error("caught render error", error, getComponentTrace(errorInfo));
};

const logRecoverableRenderError = (error: unknown, errorInfo: ErrorInfo): void => {
    log.error("recoverable render error", error, getComponentTrace(errorInfo));
};

const openContainer = (container: Container, options: RootOptions): OpaqueRoot => {
    injectIntoDevTools(reconciler);
    const root = new RenderRoot(container);
    const onUncaughtError = options.onUncaughtError ?? rethrowUncaughtError;
    const onCaughtError = options.onCaughtError ?? logCaughtRenderError;
    setUncaughtErrorHandler(root, onUncaughtError);

    return reconciler.createContainer(
        root,
        ConcurrentRoot,
        null,
        false,
        null,
        options.identifierPrefix ?? "",
        onUncaughtError,
        (error: unknown, errorInfo: CaughtErrorInfo): void => {
            destroyDiscardedWindows(root);
            onCaughtError(error, errorInfo);
        },
        options.onRecoverableError ?? logRecoverableRenderError,
        (): void => undefined,
        null,
    ) as OpaqueRoot;
};

const unmountContainer = (container: OpaqueRoot): void => {
    reconciler.updateContainer(null, container, null, null);
    activeRoots.delete(container);
};

const mountContainer = (container: OpaqueRoot, element: ReactNode): void => {
    if (element === null) {
        unmountContainer(container);

        return;
    }

    hasRendered = true;
    activeRoots.add(container);
    reconciler.updateContainer(element, container, null, null);
};

/**
 * Creates a render root for a GTKX application. Uncaught render errors are rethrown, errors caught by an
 * error boundary are logged, and errors React recovered from by rendering again are logged.
 *
 * A root created for a container owns its rendered children separately from the component that created the
 * container, until its `unmount()` is called. A tab rendered into an `Adw.TabView` this way keeps its native widget
 * and React state after libadwaita transfers it to another window and the original view unmounts. The tab view
 * navigator keeps a transferred screen mounted only until the window that opened it closes, unless a
 * `TabViewScreenOwner` renders the windows; see [Tabs Across Windows](https://gtkx.dev/v2/guide/tab-windows).
 *
 * @param container The GObject to render into; defaults to the shared {@link rootElement}, which holds no object.
 * @param options Error callbacks and the `useId` prefix; each callback left out falls back to the behavior above.
 */
const createRoot = (container: Container = rootElement, options: RootOptions = {}): Root => {
    const opaque = openContainer(container, options);

    return {
        render: (element) => {
            mountContainer(opaque, element);
        },
        unmount: () => {
            unmountContainer(opaque);
        },
    };
};

/**
 * Registers a listener that {@link quit} calls before it unmounts the render roots.
 *
 * @returns A function that removes the listener.
 */
const onQuit = (listener: () => void): (() => void) => {
    quitListeners.add(listener);

    return () => {
        quitListeners.delete(listener);
    };
};

/**
 * Unmounts every render root that currently holds a mounted tree and quits each application element it unmounts, as
 * `application.quit()` does, so the application ends even while it holds itself with `hold()`.
 *
 * @returns `Gdk.EVENT_STOP` when at least one root came down, so a close-request handler keeps GTK4 from closing the
 * window itself, and `Gdk.EVENT_PROPAGATE` when there was nothing to unmount, so the default handler still runs.
 */
const quit = (): typeof Gdk.EVENT_PROPAGATE | typeof Gdk.EVENT_STOP => {
    const containers = [...activeRoots];

    for (const listener of [...quitListeners]) {
        listener();
    }

    for (const container of containers) {
        unmountContainer(container);
    }

    return containers.length > 0 ? Gdk.EVENT_STOP : Gdk.EVENT_PROPAGATE;
};

/**
 * Quits as {@link quit} does, then starts the app again once the process ends. Pending work that keeps the process
 * running, such as a timer, delays the new start. Under `gtkx dev`, the development server starts the app again.
 *
 * The app starts with the arguments and the environment of this process, so a variable set in `process.env` before the
 * call reaches it. Once a root has rendered, `--gapplication-service` is left out, so an app that D-Bus or autostart
 * launched opens its window. Before the first render it is kept, so such an app still starts without its windows.
 *
 * An app packaged as an AppImage starts from its image. A signal that ends the process, such as `SIGTERM`, cancels the
 * new start. In a test that imports `@gtkx/testing`, it only quits.
 */
const relaunch = (): void => {
    requestRelaunch(hasRendered);
    quit();
};

/**
 * Renders children into a container other than the surrounding tree.
 *
 * @param container The GObject to render into, or {@link rootElement} to render at the top level.
 */
const createPortal = (children: ReactNode, container: Container, key?: string): ReactPortal =>
    reconciler.createPortal(children, container, null, key ?? null);

/**
 * Runs `fn`, then commits the updates it scheduled, and any other pending synchronous updates, before returning, as
 * React DOM's `flushSync` does. The handlers that the commit holds until its layout effects have run, such as the
 * `onRealize` of an element it adds to a shown window, also run before it returns.
 *
 * React commits the state updates a handler makes no earlier than the end of the GLib main-loop iteration that called
 * the handler, and GTK can call other handlers in that iteration first: a `GtkGLArea` calls `onRender` right after
 * `onResize`, and pointer motion arrives in the same iteration as the frame it moves. Wrap an update in `flushSync`
 * when those handlers, or that frame, must see it. Every call renders and commits synchronously, so keep it to the
 * updates that need it.
 *
 * Called while React renders or commits, such as from a component body or an effect, it runs `fn` without committing
 * and logs an error outside production.
 *
 * @param fn The function whose updates to commit.
 * @returns What `fn` returns.
 */
const flushSync = <R>(fn: () => R): R => {
    const isRendering = reconciler.isAlreadyRendering();

    try {
        const result = reconciler.flushSyncFromReconciler(fn);

        if (!isRendering) {
            flushQueuedNotifies();
        }

        return result;
    } finally {
        if (isRendering && process.env.NODE_ENV !== "production") {
            console.error(
                "flushSync was called from inside a lifecycle method. React cannot flush when React is already rendering. Consider moving this call to a scheduler task or micro task.",
            );
        }
    }
};

/**
 * Runs `fn`, then commits the updates it scheduled before returning, as {@link flushSync} does, but leaves the handlers
 * the commit holds to the microtask that runs those of every other commit, where an error one throws stays uncaught.
 */
const commitSync = (fn: () => void): void => {
    reconciler.flushSyncFromReconciler(fn);
};

export {
    createRoot,
    quit,
    relaunch,
    onQuit,
    createPortal,
    commitSync,
    flushSync,
    type CaughtErrorInfo,
    type Root,
    type RootOptions,
};
