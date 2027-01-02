import type { Root, RootElement } from "@gtkx/react";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { createRoot } from "@gtkx/react";
import { isRootElement, onQuit, ParentWindowContext, applyMappedAccessible } from "@gtkx/react/internal";
import { type ErrorInfo, type ReactNode, StrictMode } from "react";
import type { RenderResult } from "./bound-queries.js";
import type { QueryMap, RenderOptions } from "./types.js";
import { act, runInAct, runWithActEnvironment } from "./act.js";
import { addToCleanupQueue, runCleanup, runCleanupCallbacks } from "./cleanup-registry.js";
import { getConfig } from "./config.js";
import { scheduleWhenWindowReady } from "./frame-sync.js";
import {
    createHarnessWindow,
    findTransients,
    InitialFocus,
    placeCaretAtEnd,
    presentHarnessWindow,
} from "./harness-window.js";
import { dismissNotifications } from "./notifications.js";
import { clearScreen, createDebugUtilities, setScreen } from "./screen.js";
import { type Container, roots, TOPLEVELS } from "./traversal.js";
import { endActiveDrags, resetClipboard, resetUserEventState } from "./user-event/index.js";
import { waitFor } from "./wait-for.js";
import { requireWidget } from "./widget-target.js";
import {
    findPresentedWindowFailure,
    findRenderedWindowFailure,
    mappedToplevels,
    watchActivationDecision,
} from "./window-state.js";
import { within } from "./within.js";

type ActiveRender = {
    root: Root;
    window: Gtk.Window | null;
    errors: RenderErrorState;
    application: Gio.Application | null;
    hasQuit: boolean;
};

type ResolvedContainer = {
    containerInfo: Gtk.Widget | RootElement;
    window: Gtk.Window | null;
};

type RenderErrorState = {
    lastError: Error | null;
};

type WindowFailureReporter = (window: Gtk.Window) => string | null;
type SettleAction = "render" | "rerender";

const activeRenders: Set<ActiveRender> = new Set();

const settleWindow = async (
    window: Gtk.Window | null,
    findFailure: WindowFailureReporter,
    action: SettleAction,
): Promise<void> => {
    const timeout = getConfig().windowActivationTimeout;
    using _decision = window === null ? null : watchActivationDecision(window);

    await runWithActEnvironment(
        false,
        () =>
            new Promise<void>((resolve) => {
                scheduleWhenWindowReady(window, (target) => findFailure(target) === null, timeout, resolve);
            }),
    );

    applyMappedAccessible();
    const failure = window === null ? null : findFailure(window);

    if (failure !== null) {
        throw new Error(
            `${action} timed out after ${String(timeout)}ms waiting for the window it rendered into: ${failure}. ` +
                "Platform state such as focus is only readable once that window is allocated and active.",
        );
    }
};

const flushRender = async (active: ActiveRender, action: () => void): Promise<void> => {
    try {
        await runInAct(async () => {
            action();
            await Promise.resolve();
        });

        if (active.errors.lastError !== null) {
            throw active.errors.lastError;
        }
    } finally {
        active.errors.lastError = null;
    }
};

const disposeActiveRender = async (active: ActiveRender): Promise<void> => {
    if (!activeRenders.delete(active)) {
        return;
    }

    try {
        await flushRender(active, active.root.unmount);
    } finally {
        active.window?.destroy();
        active.application?.quit();
    }
};

const closeOpenWindows = async (): Promise<void> => {
    await act(() => {
        for (const window of mappedToplevels()) {
            window.close();

            if (window.getMapped()) {
                window.destroy();
            }
        }
    });
};

const disposeAllActiveRenders = async (): Promise<void> => {
    await runCleanupCallbacks(activeRenders.values().map((active) => () => disposeActiveRender(active)));
};

const resolveContainer = (container: RenderOptions["container"]): ResolvedContainer => {
    if (isRootElement(container)) {
        return { containerInfo: container, window: null };
    }

    if (container instanceof Gtk.Widget) {
        return { containerInfo: container, window: null };
    }

    if (container !== undefined) {
        requireWidget(container);
    }

    const { window, content } = createHarnessWindow();

    return { containerInfo: content, window };
};

const findFirstToplevel = (baseElement: Container): Gtk.Widget | undefined => {
    const [first] = roots(baseElement);

    return first;
};

const firstToplevelWidget = (baseElement: Container): Gtk.Widget => {
    const first = findFirstToplevel(baseElement);

    if (first) {
        return first;
    }

    throw new Error("render() produced no widgets: ensure the element renders visible content");
};

const waitForFirstWindow = async (active: ActiveRender, baseElement: Container): Promise<void> => {
    const timeout = getConfig().windowActivationTimeout;

    const hasWindow = await waitFor(
        () => {
            const isShown = roots(baseElement).some((root) => root.getMapped());

            if (!isShown && active.errors.lastError === null && !active.hasQuit) {
                throw new Error(
                    `render timed out after ${String(timeout)}ms waiting for the element to show a window. Ensure ` +
                        "that it renders one, and that the data it suspends on arrives.",
                );
            }

            return isShown;
        },
        { timeout },
    );

    await flushRender(active, () => undefined);

    if (!hasWindow) {
        throw new Error(
            "The application ended before it showed a window. An application ends when its first render has no window, " +
                "in a test as when it runs: render the window at once, and show in it that its content is loading.",
        );
    }
};

const resolveResultContainer = (
    resolved: ResolvedContainer,
    container: RenderOptions["container"],
    baseElement: Container,
): Gtk.Widget => {
    if (resolved.window) {
        return resolved.window;
    }

    if (container instanceof Gtk.Widget) {
        return container;
    }

    return firstToplevelWidget(baseElement);
};

const realizedWindow = (root: Gtk.Root | null): Gtk.Window | null =>
    root instanceof Gtk.Window && root.getFrameClock() !== null ? root : null;

const settleTarget = (resolved: ResolvedContainer, container: RenderOptions["container"]): Gtk.Window | null => {
    if (resolved.window) {
        return realizedWindow(resolved.window);
    }

    if (container instanceof Gtk.Widget) {
        return realizedWindow(container.getRoot());
    }

    return realizedWindow(mappedToplevels()[0] ?? null);
};

const settlePresentedWindow = (window: Gtk.Window): Promise<void> =>
    settleWindow(realizedWindow(window), findPresentedWindowFailure, "render");

const settleTransients = async (harness: Gtk.Window): Promise<void> => {
    const settled: Set<Gtk.Window> = new Set();
    const findUnsettled = (): Gtk.Window | undefined => findTransients(harness).find((window) => !settled.has(window));

    for (let window = findUnsettled(); window !== undefined; window = findUnsettled()) {
        settled.add(window);
        placeCaretAtEnd(window);
        await settlePresentedWindow(window);
    }
};

const settleOpenedWindows = async (harness: Gtk.Window): Promise<void> => {
    await settleTransients(harness);
    const transients = findTransients(harness);
    const newest = transients.at(-1);

    if (newest !== undefined && !newest.isActive() && transients.some((window) => window.isActive())) {
        newest.setVisible(false);
        newest.present();
        placeCaretAtEnd(newest);
        await settlePresentedWindow(newest);
    }
};

const settleRender = (
    resolved: ResolvedContainer,
    container: RenderOptions["container"],
    action: SettleAction,
): Promise<void> => settleWindow(settleTarget(resolved, container), findRenderedWindowFailure, action);

const renderErrorHandlers = <Q extends QueryMap>(errors: RenderErrorState, options: RenderOptions<Q> | undefined) => ({
    onUncaughtError: (error: unknown): void => {
        errors.lastError = error instanceof Error ? error : new Error(String(error));
    },
    onCaughtError: options?.onCaughtError,
    onRecoverableError: (error: unknown, errorInfo: ErrorInfo): void => {
        options?.onRecoverableError?.(error, errorInfo);
    },
});

const applyDisplaySettings = (areAnimationsEnabled: boolean): void => {
    const settings = Gtk.Settings.getDefault();

    if (settings) {
        settings.gtkEnableAnimations = areAnimationsEnabled;
        settings.gtkCursorBlink = false;
    }
};

const queueRenderCleanups = (): void => {
    addToCleanupQueue(endActiveDrags);
    addToCleanupQueue(disposeAllActiveRenders);
    addToCleanupQueue(closeOpenWindows);
    addToCleanupQueue(clearScreen);
    addToCleanupQueue(resetClipboard);
    addToCleanupQueue(resetUserEventState);
    addToCleanupQueue(dismissNotifications);
};

const createTreeWrapper =
    (window: Gtk.Window | null, Wrapper: RenderOptions["wrapper"], isReactStrictMode: boolean) =>
    (node: ReactNode): ReactNode => {
        const wrapped = Wrapper ? <Wrapper>{node}</Wrapper> : node;

        const hosted =
            window === null ? (
                wrapped
            ) : (
                <>
                    <ParentWindowContext.Provider value={window}>{wrapped}</ParentWindowContext.Provider>
                    <InitialFocus window={window} />
                </>
            );

        return isReactStrictMode ? <StrictMode>{hosted}</StrictMode> : hosted;
    };

const mountTree = async (
    active: ActiveRender,
    { containerInfo, window }: ResolvedContainer,
    baseElement: Container,
    tree: ReactNode,
): Promise<void> => {
    const previousApplication = Gio.Application.getDefault();

    await runWithActEnvironment(false, () => {
        presentHarnessWindow(window);
    });

    const stopWatchingQuit = onQuit(() => {
        active.hasQuit = true;
    });

    try {
        await flushRender(active, () => {
            active.root.render(tree);
        });

        if (isRootElement(containerInfo) && findFirstToplevel(baseElement) === undefined) {
            await waitForFirstWindow(active, baseElement);
        }
    } finally {
        stopWatchingQuit();
        const application = Gio.Application.getDefault();
        active.application = application === previousApplication ? null : application;
    }
};

/**
 * Renders React into native widgets and returns queries, debug helpers, and lifecycle controls.
 *
 * @remarks
 * Without a container, creates and presents an 800 by 600 harness window, which the tree sees as its
 * parent window. The rendered widgets stack in a vertical box at their natural heights, so only those
 * that expand fill the window. The window grows to fit them up to 32,767 pixels tall and clips them
 * beyond that, because the cairo renderer of the system's GTK crashes on a taller window. The tree is rendered into the
 * shown window, so the windows it opens over it, such as an Adwaita dialog rendered on its own, are
 * active as in a running application. Of several opened at once, the newest is active: when another
 * one takes the activation, it is hidden and shown again, which closes the popovers open in it.
 * Initially focused editables keep their text unselected, with the caret at the end. Carets do not
 * blink, so a focused editable does not keep the display redrawing.
 *
 * With `rootElement` as the container, waits up to `windowActivationTimeout` for the tree's first
 * window, which can wait in turn for data the tree suspends on or for its application to activate.
 *
 * Rejects for a launch that opens no window, as D-Bus activation and an autostart entry can start an app. Render such an
 * app with `createRoot` inside `act`, and end the test with `quit()`: after `root.unmount()` alone, the application can
 * keep its ID for some seconds, and a test that renders the app again then fails.
 *
 * Waits for layout and activation before resolving, so focus and other platform state can be
 * read immediately. A new harness waits for its topmost window's activation; a caller-owned or rendered
 * window waits for application activation, since only presentation can claim it. Either wait also ends
 * once the compositor maps the window without activating it, as it does a layer surface that takes no
 * keyboard focus. A container that is not shown requires no activation wait.
 *
 * Widgets outside all toplevels or inside a hidden window cannot receive pointer or keyboard
 * input. `userEvent` rejects after `actionabilityTimeout`; use `fireEvent` to drive them directly.
 *
 * Errors an error boundary catches go to `onCaughtError` and do not fail the test. An error no boundary
 * catches rejects this render, or the next rerender, unmount or cleanup, with that error.
 *
 * @param element React element to render.
 * @param options Container, wrapper, custom queries, and render settings.
 * @returns Bound queries, debug helpers, and rerender/unmount controls.
 * @throws If a tree rendered into `rootElement` shows no window, or a shown window is not laid out and
 * activated, within `windowActivationTimeout`, or the tree throws an error no boundary catches. A tree whose application
 * ends without a window rejects at once.
 */
const render = async <Q extends QueryMap = Record<never, never>>(
    element: ReactNode,
    options?: RenderOptions<Q>,
): Promise<RenderResult<Q>> => {
    applyDisplaySettings(options?.areAnimationsEnabled === true);
    const baseElement: Container = options?.baseElement ?? TOPLEVELS;
    const resolved = resolveContainer(options?.container);
    const errors: RenderErrorState = { lastError: null };
    const root = createRoot(resolved.containerInfo, renderErrorHandlers(errors, options));
    const active: ActiveRender = { root, window: resolved.window, errors, application: null, hasQuit: false };
    activeRenders.add(active);
    queueRenderCleanups();
    const isReactStrictMode = options?.isReactStrictMode ?? getConfig().isReactStrictMode;
    const wrap = createTreeWrapper(resolved.window, options?.wrapper, isReactStrictMode);
    await mountTree(active, resolved, baseElement, wrap(element));

    if (resolved.window === null) {
        await settleRender(resolved, options?.container, "render");
    } else {
        await settlePresentedWindow(resolved.window);
        await settleOpenedWindows(resolved.window);
    }

    const container = resolveResultContainer(resolved, options?.container, baseElement);

    const result: RenderResult<Q> = {
        ...within(baseElement, options?.queries),
        container,
        baseElement,
        unmount: async () => {
            await disposeActiveRender(active);
        },
        rerender: async (newElement: ReactNode) => {
            await flushRender(active, () => {
                root.render(wrap(newElement));
            });

            await settleRender(resolved, options?.container, "rerender");
        },
        ...createDebugUtilities(baseElement),
    };

    setScreen(result);

    return result;
};

/**
 * Unmounts every active render, quits the applications those renders started, and runs all
 * registered cleanup callbacks, resetting the screen, the clipboard and the input the default `userEvent` still holds,
 * and dismissing the notifications the test service shows. After a test that rendered, it also closes every window
 * still open, as a user would, so a `Gtk.FileDialog` the test left open is dismissed and its promise rejects. A window
 * that refuses to close is destroyed. Called automatically after each test. Once a test file ends, the roots it created
 * itself with `createRoot` are unmounted too.
 */
const cleanup = async (): Promise<void> => {
    await runCleanup();
};

export { render, cleanup };
