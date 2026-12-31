import type { Screen } from "./bound-queries.js";
import type { DebugUtilities } from "./types.js";
import { logWidget, type PrettyWidgetOptions } from "./pretty-widget.js";
import { logRoles } from "./role-helpers.js";
import { captureScreen } from "./screenshot.js";
import { type Container, TOPLEVELS } from "./traversal.js";
import { within } from "./within.js";

const createDebugUtilities = (baseElement: Container): DebugUtilities => ({
    debug: (element: Container | Container[] = baseElement, options?: PrettyWidgetOptions) => {
        logWidget(element, options);
    },
    logRoles: () => {
        logRoles(baseElement);
    },
    screenshot: captureScreen,
});

const openWindows: Screen = { ...within(TOPLEVELS), ...createDebugUtilities(TOPLEVELS) };
const activeScreen: { current: Screen } = { current: openWindows };

/**
 * Queries and debug utilities bound to the most recent render, which search the current toplevel windows unless that
 * render set a `baseElement`. Without a render, they search the current toplevel windows too, such as those of an app
 * that the test started with `createRoot`.
 */
const screen: Screen = new Proxy({} as Screen, {
    get: (_target, property): unknown => Reflect.get(activeScreen.current, property),
});

const setScreen = (result: Screen): void => {
    activeScreen.current = result;
};

const clearScreen = (): void => {
    activeScreen.current = openWindows;
};

export { createDebugUtilities, screen, setScreen, clearScreen };
