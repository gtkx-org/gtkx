import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { loadConfig } from "@gtkx/config";
import {
    configDependenciesFor,
    LIBRARY_APPLICATION_ID,
    type McpSettings,
    resolveMcpSettings,
} from "@gtkx/config/internal";
import { createLogger, errorMessage, installGracefulShutdown, type Logger } from "@gtkx/utils";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import type { ConnectionErrorEvent } from "./transport.js";
import packageManifest from "../package.json" with { type: "json" };
import { type AppRegisteredEvent, AppRouter, type AppUnregisteredEvent } from "./app-router.js";
import { ConnectionRegistry } from "./connection-registry.js";
import {
    type AppInfo,
    clickParams,
    DEFAULT_SUBTREE_DEPTH,
    DEFAULT_TEXT_LENGTH,
    dragAndDropParams,
    dragParams,
    fireEventParams,
    longPressParams,
    MAX_SUBTREE_WIDGETS,
    pointerParams,
    pressKeysParams,
    queryParams,
    rotateParams,
    screenshotParams,
    scrollParams,
    treeParams,
    typeParams,
    widgetPointParams,
    widgetPropsParams,
    zoomParams,
    slideParams,
    swipeParams,
} from "./protocol/schemas.js";
import {
    buildReferenceTools,
    createReferenceProvider,
    findProjectRoot,
    resolveProjectRoot,
    type ReferenceProvider,
    registerReferenceResources,
} from "./reference.js";
import { resolveMcpSocketAddress } from "./socket-path.js";
import { SocketServer } from "./socket-server.js";
import { selectTools } from "./tool-filter.js";
import { defineTool, imageContent, registerTool, textContent, textError, type Tool } from "./tool.js";

/** Configuration for an independently managed MCP server. */
type CreateMcpServerOptions = {
    /** MCP transport; defaults to the process standard input and output. */
    transport?: Transport;
    /**
     * Directory the server starts in, the current directory by default. The project containing it answers API
     * reference requests without an explicit root, and only an app from that project takes widget requests without
     * an application ID; outside a project they go to the first connected app.
     */
    cwd?: string;
    socketPath?: string;
    version: string;
    settings?: McpSettings;
};

/** Server configuration when running from an application or command entry point. */
type ServerOptions = {
    transport?: Transport;
    socketPath?: string;
    signal?: AbortSignal;
    cwd?: string;
    tools?: string[];
    isReadOnly?: boolean;
};

/**
 * Lifecycle of a server and its application socket. Starting does not fail while another GTKX MCP server owns the
 * socket: the reference tools work at once, and the widget tools claim the socket on their next call once it is
 * free.
 */
type McpServerHandle = {
    start(): Promise<void>;
    stop(): Promise<void>;
};

type ServerLifecycle = {
    transport: Transport | undefined;
    disconnectStdio: (() => void) | undefined;
    socketServer: SocketServer;
    mcpServer: McpServer;
    appRouter: AppRouter;
    referenceProvider: ReferenceProvider;
    socketPath: string;
    isStopRequested: boolean;
    startup: Promise<void> | null;
    shutdown: Promise<void> | null;
};

type ServerParts = Pick<
    ServerLifecycle,
    "transport" | "socketServer" | "mcpServer" | "appRouter" | "referenceProvider" | "socketPath"
>;

type AppWindow = { id: string; title: string | null };
type AppWithWindows = AppInfo & { windows?: AppWindow[]; error?: string };
type ClickResult = { isHandled?: boolean };
type DragAndDropResult = { isDropped?: boolean; isHeld?: boolean };
type ScrollResult = { isHandled?: boolean };
type SlideResult = { value: number };

type PressKeysResult = {
    unhandledKeys?: string[];
    heldModifiers?: string[];
    keyWidgetId?: string;
    focusableAncestorId?: string;
};

const { version } = packageManifest;
const log: Logger = createLogger("mcp");
const DEFAULT_SETTINGS: McpSettings = { tools: [], isReadOnly: false };

const INSTRUCTIONS =
    "The widget tools drive a GTKX app running under `gtkx dev`: they read " +
    "its live widget tree, query it by accessible role and name, click and type, and capture screenshots. " +
    "They wait briefly for a starting app, so start `gtkx dev` before or alongside a widget request. " +
    "Without `applicationId` or `pid` they use the app of the project this server started in, and fail when it is " +
    "not running instead of using another project's app; pass an `applicationId` from `gtkx_list_apps` to drive any " +
    "running app, or a `pid` to drive one of several running copies of an app. One GTKX MCP server at a time drives " +
    "the apps: while another one owns the app socket, the widget tools fail and say so, and they take the socket " +
    "over once that server stops. " +
    "The reference tools answer from the " +
    "bindings generated for a specific project, so they describe that project's GIR libraries rather than " +
    "the GNOME platform in general; prefer them over recalled Adwaita or GTK knowledge, which is usually C, " +
    "PyGObject or GJS and does not apply here.\n\n" +
    "Widget IDs are valid only while the widget is mounted. After a dialog closes, a list re-renders, or " +
    "fast refresh patches a component, re-read the tree or re-run the query instead of reusing an ID.\n\n" +
    "An error the app raises while handling an interaction, such as a render error or an exception from a signal " +
    "handler, comes back in the tool result, and `gtkx dev` ends the app and starts it again after a saved fix, as " +
    "it does for any uncaught error. An error from using a tool on the wrong widget, such as typing into a button " +
    "or clicking one behind an open dialog, comes back only in the tool result, which says what blocks it or lists the " +
    "widget to target instead.";

const APPLICATION_ID_DESCRIPTION =
    "Application ID to query, as `gtkx_list_apps` lists it. Of several running copies of the app, it selects the " +
    "one from this server's project, or else the one that connected last; pass `pid` to select another. If neither " +
    "is specified, a server started inside a project uses the app from that project and never another project's: " +
    "the call fails when no app from the project registers in time. `gtkx storybook` registers its explorer under " +
    "the project's ID with a `.Storybook` suffix; the project's app is preferred over it, and while the project's " +
    "app is reconnecting (when this server has just started, or after a `gtkx dev` restart) the tool waits for it " +
    "instead of using the explorer. A server started outside a project uses the first connected app. The tool " +
    "waits briefly for the requested app to register.";

const PID_DESCRIPTION =
    "Process ID of the app to query, as `gtkx_list_apps` lists it. It selects one of several running copies of an " +
    "app, such as those of two Git worktrees. An app has a new process ID each time `gtkx dev` starts it again.";

const APP_TIMEOUT_DESCRIPTION =
    "Milliseconds to wait for the requested app to register, or, without `applicationId` or `pid`, for an app from " +
    "this server's project, including the time the project's app gets to reconnect before its Storybook explorer " +
    "is used (default: 10000).";

const WIDGET_ID_DESCRIPTION =
    "Widget ID obtained from `gtkx_get_widget_tree`, `gtkx_query_widgets`, or `gtkx_get_widget_props`. " +
    "IDs are scoped to one running copy of an app. An ID stays valid for as long as its widget is mounted and stops " +
    "resolving once the widget is unmounted.";

const applicationIdShape = {
    applicationId: z.string().optional().describe(APPLICATION_ID_DESCRIPTION),
    pid: z.number().int().optional().describe(PID_DESCRIPTION),
    appTimeout: z.number().int().nonnegative().optional().describe(APP_TIMEOUT_DESCRIPTION),
};

const POINT_X_DESCRIPTION = "Horizontal coordinate in the widget, in pixels from its left edge; defaults to its middle";
const POINT_Y_DESCRIPTION = "Vertical coordinate in the widget, in pixels from its top edge; defaults to its middle";

const widgetPointShape = {
    ...applicationIdShape,
    ...describeParams(widgetPointParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        x: POINT_X_DESCRIPTION,
        y: POINT_Y_DESCRIPTION,
    }),
};

const POINTER_TYPE_DESCRIPTION =
    "What presses the widget: `mouse`, the default, or `touch` for a finger, which a gesture that only takes touch needs";

const clickShape = {
    ...applicationIdShape,
    ...describeParams(clickParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        x: POINT_X_DESCRIPTION,
        y: POINT_Y_DESCRIPTION,
        count: "How many times to click in a row: 2 for a double click and 3 for a triple click; defaults to 1",
        pointerType: POINTER_TYPE_DESCRIPTION,
    }),
};

const longPressShape = {
    ...applicationIdShape,
    ...describeParams(longPressParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        x: POINT_X_DESCRIPTION,
        y: POINT_Y_DESCRIPTION,
        pointerType: POINTER_TYPE_DESCRIPTION,
    }),
};

const widgetPropsShape = {
    ...applicationIdShape,
    ...describeParams(widgetPropsParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        properties:
            'GObject property names to read as well, in kebab-case or camelCase ("current-breakpoint" or ' +
            '"currentBreakpoint"). Omit for the summary alone.',
        maxDepth:
            `How many levels of descendants to include: ${String(DEFAULT_SUBTREE_DEPTH)} by default, and 0 ` +
            `for the widget on its own. At most ${String(MAX_SUBTREE_WIDGETS)} widgets come back whatever ` +
            "the depth, and any widget whose own direct children were left out has a `hiddenChildren` count.",
        maxTextLength:
            `How many characters of each \`name\`, \`description\` and \`text\` to include: ` +
            `${String(DEFAULT_TEXT_LENGTH)} by default. A longer one ends with the number of characters left out.`,
    }),
};

const treeShape = {
    ...applicationIdShape,
    ...describeParams(treeParams.shape, {
        rootId:
            "Render only the subtree rooted at this widget ID (from a prior tree or query). Omit for the " +
            "whole app.",
        maxDepth:
            "Limit how many levels deep to render, and 0 for the root widget on its own; deeper " +
            "descendants are summarized with a count. Combine with rootId to drill in without dumping " +
            "the whole tree.",
    }),
};

const listAppsShape = {
    waitForApps: z
        .boolean()
        .optional()
        .describe(
            "If true, wait for at least one app to register before returning. Use it while the app is still starting.",
        ),
    timeout: z.number().optional().describe("Timeout in milliseconds when waitForApps is true (default: 10000)"),
};

const queryWidgetsShape = {
    ...applicationIdShape,
    ...describeParams(queryParams.shape, {
        by:
            'What to compare value with: "role" the accessible role (such as "button" or "checkbox"), "text" ' +
            'the text the widget renders, "labelText" its label, and "name" the widget name (the GType name when ' +
            "none was set), the accessible name, the label and the rendered text.",
        value: "Value to search for, matched whole unless options.exact is false",
        options: "Query options",
    }),
};

const typeShape = {
    ...applicationIdShape,
    ...describeParams(typeParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        text: "Text to type",
        clear: "Clear existing text before typing",
    }),
};

const pressKeysShape = {
    ...applicationIdShape,
    ...describeParams(pressKeysParams.shape, {
        widgetId:
            `${WIDGET_ID_DESCRIPTION} A widget that can take focus, or passes it to a child as a menu button ` +
            "does to its button, is focused first, as a user would before typing. One that cannot, such as the switch inside a switch row, leaves the window's focus where it " +
            "is, and the result identifies the widget the keys went to and the nearest ancestor that can take focus to " +
            "press the keys on instead. Omit " +
            "it to press the keys on the focused widget of the active window, or of the first window when none is " +
            "active.",
        keys:
            "Keys to press in order. A plain character presses that key. Name other keys in braces: {Enter}, " +
            "{Escape}, {Tab}, {Backspace}, {Delete}, {Space}, {ArrowUp}, {ArrowDown}, {ArrowLeft}, {ArrowRight}, " +
            "{Home}, {End}, {PageUp}, {PageDown}, {F1} to {F12}, or any key by its GDK name, such as {Print}, " +
            "{Insert} or {XF86AudioMute}. Hold a modifier with {Control>}, {Shift>}, {Alt>}, {Super>} or {Meta>} " +
            "and release it with {/Control} and so on, so Ctrl+S is `{Control>}s{/Control}`.",
    }),
};

const pointerShape = {
    ...applicationIdShape,
    ...describeParams(pointerParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        input:
            "One pointer token: [MouseLeft], [MouseRight] or [MouseMiddle] clicks that button, a trailing > " +
            "presses and holds it ([MouseRight>]) and a leading / releases it ([/MouseRight]). click, down and " +
            "up are the left button.",
        x: POINT_X_DESCRIPTION,
        y: POINT_Y_DESCRIPTION,
    }),
};

const dragShape = {
    ...applicationIdShape,
    ...describeParams(dragParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        dx: "Horizontal distance in pixels from the start point to where the pointer is released",
        dy: "Vertical distance in pixels from the start point to where the pointer is released",
        button: "Button to hold during the drag: 1 for the primary button (the default), 2 middle, 3 secondary",
        startX: "Horizontal coordinate in the widget the drag begins at, in pixels from its left edge; defaults to 0",
        startY: "Vertical coordinate in the widget the drag begins at, in pixels from its top edge; defaults to 0",
        steps: "Number of evenly spaced moves to the release point, each a drag update; defaults to 2",
        offsets:
            "Offsets from the start point to move through, in order, before the release point, used instead of " +
            "`steps`, such as the points of a curved stroke",
        pointerType: POINTER_TYPE_DESCRIPTION,
    }),
};

const swipeShape = {
    ...applicationIdShape,
    ...describeParams(swipeParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        velocityX: "Horizontal velocity in pixels per second; positive swipes right",
        velocityY: "Vertical velocity in pixels per second; positive swipes down",
        pointerType: POINTER_TYPE_DESCRIPTION,
    }),
};

const scrollShape = {
    ...applicationIdShape,
    ...describeParams(scrollParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        x: "Wheel notches for scroll handlers and pixels for a scrolled window; positive scrolls right",
        y: "Wheel notches for scroll handlers and pixels for a scrolled window; positive scrolls down",
        atX: POINT_X_DESCRIPTION,
        atY: POINT_Y_DESCRIPTION,
    }),
};

const zoomShape = {
    ...applicationIdShape,
    ...describeParams(zoomParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        scale: "Scale the zoom gestures report: above 1 spreads the fingers to zoom in, below 1 pinches to zoom out",
        x: POINT_X_DESCRIPTION,
        y: POINT_Y_DESCRIPTION,
    }),
};

const rotateShape = {
    ...applicationIdShape,
    ...describeParams(rotateParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        angle: "Angle in radians that the rotate gestures report",
        deltaAngle: "Difference in radians with the angle before the turn; defaults to `angle`",
        x: POINT_X_DESCRIPTION,
        y: POINT_Y_DESCRIPTION,
    }),
};

const slideShape = {
    ...applicationIdShape,
    ...describeParams(slideParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        value:
            "Value to move to, within the range the widget reports, which for an adjustment ends at its upper bound " +
            "less its page size",
    }),
};

const dragAndDropShape = {
    ...applicationIdShape,
    ...describeParams(dragAndDropParams.shape, {
        sourceWidgetId:
            "Widget to drag from. Omit it to go on with the drag that an earlier call held. " + WIDGET_ID_DESCRIPTION,
        targetWidgetId: `Widget to drop onto, or to hold the drag over. ${WIDGET_ID_DESCRIPTION}`,
        x: "Horizontal coordinate in the target widget to drop at, in pixels from its left edge; defaults to its middle",
        y: "Vertical coordinate in the target widget to drop at, in pixels from its top edge; defaults to its middle",
        hold:
            "Whether to keep the button pressed over the target instead of dropping, so that a later call without " +
            "`sourceWidgetId` can drop there or on a widget that has appeared; defaults to false",
    }),
};

const fireEventShape = {
    ...applicationIdShape,
    ...describeParams(fireEventParams.shape, {
        widgetId: WIDGET_ID_DESCRIPTION,
        signal: "GObject signal name to emit",
        args: "Arguments to pass to the signal",
    }),
};

const screenshotShape = {
    ...applicationIdShape,
    ...describeParams(screenshotParams.shape, {
        windowId:
            "Window ID to capture. If not specified, captures the active window, or the first shown window when " +
            "none is active; hidden windows are never picked.",
        display:
            "Capture the whole display as the compositor shows it instead of one window, with every window, " +
            "popover, menu, tooltip and layer surface on it in place. Only a session started with `--headless` " +
            "can be captured this way, and the app's machine needs `grim`.",
        path:
            "Absolute path to write the PNG to on the app's machine. If set, the screenshot is saved there " +
            "in addition to being returned.",
    }),
    returnImage: z
        .boolean()
        .optional()
        .describe(
            "Return the PNG as image content (default: true). Set false with `path` to save the image " +
                "and return only its file location.",
        ),
};

const REFUSED_DROP =
    "Dragged onto the target, but no drop target there took the drop: they refused the content's type or the drag's " +
    "actions, or their accept or drop handler refused it. If you dragged a column title onto another one, GTK did not " +
    "reorder the columns.";

const HELD_DRAG =
    "Holding the drag over the target. Call gtkx_drag_and_drop again without `sourceWidgetId` to drop it there or on " +
    "another widget. Until then, use only tools that read, as the others would move or press the same pointer.";

const UNHANDLED_SCROLL =
    "Scrolled, but nothing on the widget or its ancestors handled the scroll: no scroll handler took it, and no " +
    "scrolled window could move further that way.";

const UNHANDLED_CLICK =
    "Clicked, but nothing on the widget or its ancestors handled the click. If a menu or popover was open, the click " +
    "only closed it: click again. Widgets that handle clicks themselves, such as a color chooser's swatches, need a " +
    "real pointer, which only a session started with --headless has, while no modifier is held and the widget is in " +
    "view. If nothing changed, press {Space} or {Enter} on the widget with gtkx_press_keys.";

function describeParams<Shape extends Record<string, z.ZodType>>(
    shape: Shape,
    descriptions: { [Key in keyof Shape]: string },
): Shape {
    const described: [string, z.ZodType][] = Object.entries(shape).map(([key, schema]) => [
        key,
        schema.describe(descriptions[key as keyof Shape]),
    ]);

    return Object.fromEntries(described) as Shape;
}

const connectStdio = async (mcpServer: McpServer, stop: () => Promise<void>): Promise<() => void> => {
    const transport = new StdioServerTransport();

    const disconnected = (): void => {
        void stop().catch((error: unknown) => log.error(String(error)));
    };

    const dispose = (): void => {
        process.stdin.off("end", disconnected);
        process.stdin.off("close", disconnected);
    };

    process.stdin.on("end", disconnected);
    process.stdin.on("close", disconnected);

    try {
        await mcpServer.connect(transport);

        return dispose;
    } catch (error) {
        dispose();
        throw error;
    }
};

const logSocketError = (event: Event): void => {
    const error = (event as ConnectionErrorEvent).detail;
    const code = (error as NodeJS.ErrnoException).code;

    if (code === "EPIPE" || code === "ECONNRESET") {
        return;
    }

    log.error(`socket error: ${error.message}`);
};

const appWithWindows = async (appRouter: AppRouter, app: AppInfo): Promise<AppWithWindows> => {
    try {
        const result = await appRouter.sendToApp<{ windows: AppWindow[] }>(app, "app.getWindows", {});

        return { ...app, windows: result.windows };
    } catch (error) {
        return { ...app, error: errorMessage(error) };
    }
};

const listAppsTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_list_apps",
        title: "List apps",
        kind: "readOnly",
        description:
            "List connected GTKX applications and their open windows. Each running copy of an app is listed, with " +
            "its own `pid`. An app whose windows cannot be read, such as one an error stopped under `gtkx dev`, " +
            "has `error` in place of `windows`. Returns the current snapshot unless waitForApps is true; only the " +
            "first seconds of a new server session wait for running apps to reconnect.",
        inputSchema: listAppsShape,
        handler: async ({ waitForApps, timeout }) => {
            await (waitForApps ? appRouter.waitForAnyApp(timeout) : appRouter.waitForStartupReconnect());
            const apps = appRouter.getApps();
            const appsWithWindows = await Promise.all(apps.map((app) => appWithWindows(appRouter, app)));

            return textContent(JSON.stringify(appsWithWindows, null, 2));
        },
    });

const screenshotResult = (
    result: { data: string; mimeType: string; savedPath?: string },
    shouldReturnImage: boolean,
): CallToolResult => {
    if (result.savedPath === undefined) {
        return shouldReturnImage
            ? imageContent(result.data, result.mimeType)
            : textError(
                  "Nothing to return: `returnImage` was false and no `path` was given, so the screenshot was " +
                      "neither saved nor returned. Pass `path` to save it, or leave `returnImage` unset.",
              );
    }

    const saved = { type: "text", text: `Screenshot saved to ${result.savedPath}` } as const;

    if (!shouldReturnImage) {
        return { content: [saved] };
    }

    return { content: [saved, { type: "image", data: result.data, mimeType: result.mimeType }] };
};

const screenshotTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_take_screenshot",
        title: "Take screenshot",
        kind: "readOnly",
        description:
            "Capture a screenshot of a window, or with `display` of the whole headless display. Returns " +
            "base64-encoded PNG image data, and optionally writes " +
            "the PNG to `path` on the app's machine. You can't target widgets from a screenshot; use " +
            "`gtkx_get_widget_tree` to find widget IDs for interaction. A screenshot taken right after an " +
            "interaction can catch an animation midway; take another once it finishes.",
        inputSchema: screenshotShape,
        handler: async ({ applicationId, pid, appTimeout, returnImage, ...params }) => {
            const result = await appRouter.sendToApp<{ data: string; mimeType: string; savedPath?: string }>(
                { applicationId, pid },
                "widget.screenshot",
                params,
                { appTimeout },
            );

            return screenshotResult(result, returnImage !== false);
        },
    });

const widgetPropsTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_get_widget_props",
        title: "Get widget properties",
        kind: "readOnly",
        description:
            "Read a widget's type, accessible role, accessible name, text, sensitivity, visibility, CSS classes, " +
            "accessible states and descendants. `isVisible` is false for a widget that is not shown, also because a " +
            "parent is hidden, its popover is closed or its stack shows another page; request the `visible` property " +
            "for the widget's own setting. `description`, the accessible description, and `checked`, `pressed`, " +
            "`selected`, `expanded`, `busy`, `invalid` and `required` each appear only on a widget that has them. " +
            "The `text` of a field that hides what the user types is a dot for each character, also in the " +
            "`name` or `description` of another widget and while the field shows it. Names, descriptions " +
            `and texts end after ${String(DEFAULT_TEXT_LENGTH)} characters; \`maxTextLength\` changes that. ` +
            `Defaults to ${String(DEFAULT_SUBTREE_DEPTH)} levels; \`maxDepth\` changes ` +
            `the depth. Results contain at most ${String(MAX_SUBTREE_WIDGETS)} widgets, in breadth-first ` +
            "order. `hiddenChildren` counts omitted direct children; query that widget's ID to expand it. " +
            "Use `gtkx_get_widget_tree` for an overview. Requested GObject `properties` appear first, " +
            "keyed by canonical kebab-case name with `{type, value}`. Enum/flags values use GType value " +
            "names, 64-bit integers use decimal strings, boxed values such as `GdkRGBA` use their string " +
            "form, and objects use their GType name plus `widgetId` for widgets. Unknown properties fail; " +
            "values that cannot be converted include a `note`.",
        inputSchema: widgetPropsShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            const result = await appRouter.sendToApp({ applicationId, pid }, "widget.getProps", params, { appTimeout });

            return textContent(JSON.stringify(result, null, 2));
        },
    });

const widgetTreeTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_get_widget_tree",
        title: "Widget tree",
        kind: "readOnly",
        description:
            "Get the widget hierarchy for a connected GTKX app. Returns a tree of widgets with their IDs, " +
            "types, roles, text, accessible names and descriptions, and the accessible states that are on. An " +
            "accessible name that equals the widget's text is left out, and so is the text of a field that hides " +
            "what the user types. For large apps, pass `maxDepth` for a shallow overview and/or " +
            "`rootId` to render just one subtree instead of the whole (possibly truncated) tree.",
        inputSchema: treeShape,
        handler: async ({ applicationId, pid, appTimeout, rootId, maxDepth }) => {
            const result = await appRouter.sendToApp<{ tree: string }>(
                { applicationId, pid },
                "widget.getTree",
                {
                    rootId,
                    maxDepth,
                },
                { appTimeout },
            );

            return textContent(result.tree);
        },
    });

const queryWidgetsTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_query_widgets",
        title: "Query widgets",
        kind: "readOnly",
        description:
            "Find widgets by role, text, name, or label; `options` narrows a role by accessible name and by " +
            "state, such as the selected rows of a list. Returns each match with its ID and the same " +
            "fixed summary `gtkx_get_widget_props` returns, with no descendants: a match that has " +
            "children has `hiddenChildren`, the count of its direct children left out. A text above " +
            `${String(DEFAULT_TEXT_LENGTH)} characters ends with the number left out, and the \`maxTextLength\` of ` +
            "`gtkx_get_widget_props` returns more of it. Read a match's subtree with `gtkx_get_widget_props` or " +
            "`gtkx_get_widget_tree`. With `options.nonWidgets`, a role also finds accessible objects that are not widgets, such as a label's " +
            "links or the items a canvas draws, which the widget tree leaves out; " +
            "`gtkx_get_widget_props` and the pointer tools, such as `gtkx_click`, take their IDs.",
        inputSchema: queryWidgetsShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            const result = await appRouter.sendToApp({ applicationId, pid }, "widget.query", params, {
                appTimeout,
                requestedWait: params.options?.timeout,
            });

            return textContent(JSON.stringify(result, null, 2));
        },
    });

function buildInspectionTools(appRouter: AppRouter): Tool[] {
    return [
        listAppsTool(appRouter),
        widgetTreeTool(appRouter),
        queryWidgetsTool(appRouter),
        widgetPropsTool(appRouter),
        screenshotTool(appRouter),
    ];
}

const dragAndDropText = ({ isDropped, isHeld }: DragAndDropResult): string => {
    if (isHeld === true) {
        return HELD_DRAG;
    }

    return isDropped === false ? REFUSED_DROP : "Dragged and dropped";
};

const slideText = (requested: number, value: number): string =>
    value === requested
        ? `Slid to ${String(value)}`
        : `Slid to ${String(requested)}, but the value is now ${String(value)}: the range rounded it, or the ` +
          "app kept a value of its own.";

const focusRedirectText = ({ keyWidgetId, focusableAncestorId }: PressKeysResult): string | null => {
    if (keyWidgetId === undefined) {
        return null;
    }

    const redirect =
        `The widget cannot take focus, so the keys went to widget ID "${keyWidgetId}" instead, the window's focus ` +
        "or an open popover that takes every key until it closes.";

    return focusableAncestorId === undefined
        ? `${redirect} No ancestor of the widget can take focus.`
        : `${redirect} To act on this widget, press the keys on widget ID "${focusableAncestorId}", its nearest ` +
              "ancestor that can take focus.";
};

const heldModifiersText = (held: string[] | undefined): string | null => {
    if (held === undefined || held.length === 0) {
        return null;
    }

    return (
        `${held.join(" and ")} ${held.length === 1 ? "stays" : "stay"} held for later key presses, clicks and ` +
        `typing until released with \`${held.map((name) => `{/${name}}`).join("")}\`.`
    );
};

const pressKeysSummary = (unhandledKeys: string[]): string =>
    unhandledKeys.length === 0
        ? "Pressed keys"
        : `Pressed keys, but nothing on the widget or its ancestors handled ${unhandledKeys.join(", ")}. Check ` +
          "that the keys went to the intended widget, and use gtkx_type to enter text in an editable widget. A " +
          "widget that reads key events itself, such as a terminal or a web view, receives keys only when the app " +
          "sets future.v3RealKeyEvents in gtkx.config.ts.";

const pressKeysText = (result: PressKeysResult): string => {
    const notes = [focusRedirectText(result), heldModifiersText(result.heldModifiers)].filter((note) => note !== null);
    const summary = pressKeysSummary(result.unhandledKeys ?? []);

    if (notes.length === 0) {
        return summary;
    }

    return `${summary}${summary.endsWith(".") ? "" : "."} ${notes.join(" ")}`;
};

const clickTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_click",
        title: "Click widget",
        kind: "action",
        description:
            "Click a widget through userEvent.click, at `x` and `y` in it or at its center, or double-click or " +
            "triple-click it with `count`, where two calls would be two single clicks. Works with " +
            "buttons, checkboxes, switches, list and grid rows, tree expanders, and column headers: a " +
            "row is selected, an expander toggles its row's expansion, and a header sorts its column. A " +
            "`GtkExpander` toggles only from its title, and a click outside an open menu or popover only closes " +
            "it. A widget a pointer cannot reach, such as one behind an open dialog, is refused with an error " +
            "saying what blocks it. A widget inside one that cannot receive pointer input, such as a tab " +
            "overview title, is refused with the widget ID of the ancestor a pointer lands on instead; click " +
            "that ID. The result says when nothing on the widget or its ancestors handled the click. Outside a " +
            "session started with --headless, that includes widgets that handle clicks themselves, such as a " +
            "color chooser's swatches; press {Space} or {Enter} on them with `gtkx_press_keys` instead.",
        inputSchema: clickShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            const result = await appRouter.sendToApp<ClickResult>({ applicationId, pid }, "widget.click", params, {
                appTimeout,
            });

            return textContent(result.isHandled === false ? UNHANDLED_CLICK : "Clicked");
        },
    });

const hoverTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_hover",
        title: "Hover widget",
        kind: "action",
        description:
            "Move the pointer onto a widget through userEvent.hover, at `x` and `y` in it or at its center, with " +
            "no button pressed, or, when the app sets `future.v3PointerCrossings`, with the one that " +
            "`gtkx_pointer` holds, as to move a drag. The motion controllers of the widget under that point and " +
            "of its ancestors receive enter and motion, so a chart, map or canvas that tracks the pointer shows " +
            "what it shows under a user's pointer there. The widget's tooltip, if it has one, shows at once and " +
            "stays until the next pointer or key input, so `gtkx_query_widgets` finds its text. A widget behind " +
            "an open dialog, a modal bottom sheet or an overlay sidebar is refused with an error naming it.",
        inputSchema: widgetPointShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            await appRouter.sendToApp({ applicationId, pid }, "widget.hover", params, { appTimeout });

            return textContent("Hovered");
        },
    });

const typeTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_type",
        title: "Type text",
        kind: "action",
        description:
            "Type text into an editable widget like Entry or TextView. A newline is typed as text and does " +
            "not submit; use `gtkx_press_keys` with {Enter} to activate an entry. Typing replaces text that " +
            "is already selected, as it does for a user: GTK selects an entry's whole text when focus moves " +
            "into it, such as when a dialog opens on it. Pass `clear` with the full text to set a value. A " +
            "widget behind an open dialog, a modal bottom sheet or an overlay sidebar is refused with an error " +
            "naming it, and typing while `gtkx_press_keys` holds a modifier is refused with an error listing it.",
        inputSchema: typeShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            await appRouter.sendToApp({ applicationId, pid }, "widget.type", params, { appTimeout });

            return textContent("Typed text");
        },
    });

const pressKeysTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_press_keys",
        title: "Press keys",
        kind: "action",
        description:
            "Press keys through userEvent.keyboard, as a user would on the keyboard: {Enter} activates an " +
            "entry and the dialog's default response, {Escape} closes a dialog or popover, and shortcuts " +
            "such as `{Control>}s{/Control}` run the actions bound to them. Keys reach the widget's own key " +
            "bindings first, such as arrows in a list or slider; otherwise {Tab}, `{Shift>}{Tab}{/Shift}` and " +
            "arrows move focus between widgets. {Space} or {Enter} also selects or activates GTK's own " +
            "widgets, such as a color chooser's swatches. The result lists the keys that nothing on the " +
            "widget or its ancestors handled. A modifier pressed with `{Control>}` stays held across calls " +
            "until released with `{/Control}`, and the result lists the modifiers left held. Use `gtkx_type` " +
            "to enter text in an editable widget. A terminal, a web view or another widget that reads key events " +
            "itself receives keys only when the app sets `future.v3RealKeyEvents` in gtkx.config.ts.",
        inputSchema: pressKeysShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            const result = await appRouter.sendToApp<PressKeysResult>(
                { applicationId, pid },
                "widget.pressKeys",
                params,
                { appTimeout },
            );

            return textContent(pressKeysText(result));
        },
    });

const pointerTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_pointer",
        title: "Press pointer button",
        kind: "action",
        description:
            "Press a mouse button on a widget through userEvent.pointer, with one pointer token in `input`. " +
            "`[MouseRight]` right-clicks: it reaches the click gestures on the " +
            "widget and its ancestors that listen for the secondary button, such as a `GtkGestureClick` with " +
            "`button={Gdk.BUTTON_SECONDARY}` that opens a context menu. `[MouseMiddle]` does the same for the " +
            "middle button, and `[MouseLeft]` clicks like `gtkx_click`. In a session started with --headless, a " +
            "click also opens the menus of text fields, terminals and other widgets that handle it themselves. Hold a button with `[MouseRight>]` " +
            "and release it with `[/MouseRight]`. The button is pressed at `x` and `y` in the widget, or at " +
            "its center. A widget behind an open dialog, a modal bottom sheet or an overlay sidebar is refused " +
            "with an error naming it.",
        inputSchema: pointerShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            await appRouter.sendToApp({ applicationId, pid }, "widget.pointer", params, { appTimeout });

            return textContent(`Applied ${params.input}`);
        },
    });

const dragTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_drag",
        title: "Drag on widget",
        kind: "action",
        description:
            "Drag the pointer across a widget through userEvent.drag, to draw a stroke on a canvas, pan a view or " +
            "move a node in an editor. The button is pressed at `startX` and `startY` in the widget, moved through " +
            "each offset and released at `dx` and `dy` from the start, so the drag gestures on the widget and its " +
            "ancestors that listen for the button emit `drag-begin`, a `drag-update` for each move and `drag-end`. " +
            "GTK's own gestures take the press first, as for a user, so a drag that starts on an entry reaches no " +
            "gesture around it. In a session started with --headless, a drag also does what GTK's own widgets do " +
            "with it: it selects text, moves the handle of a `GtkPaned` or a slider, selects under a rubber band, " +
            "swipes a carousel, and on the title of a `GtkColumnView`'s column resizes the column at its edge and " +
            "reorders it elsewhere. It fails when neither the widget nor an ancestor has a drag gesture. " +
            "`gtkx_slide` sets a slider such as a `GtkScale` to a value. To drag one widget onto another, use " +
            "`gtkx_drag_and_drop`.",
        inputSchema: dragShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            await appRouter.sendToApp({ applicationId, pid }, "widget.drag", params, { appTimeout });

            return textContent("Dragged");
        },
    });

const longPressTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_long_press",
        title: "Long-press widget",
        kind: "action",
        description:
            "Press a widget through userEvent.longPress, at `x` and `y` in it or at its center, and hold it until the " +
            "long-press gestures of the widget and its ancestors emit `pressed`, such as to open the options of a " +
            "tile. It fails when neither the widget nor an ancestor has a long-press gesture that the pointer can " +
            "trigger. Two `gtkx_pointer` calls that press and release a button do not make a long press.",
        inputSchema: longPressShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            await appRouter.sendToApp({ applicationId, pid }, "widget.longPress", params, { appTimeout });

            return textContent("Long-pressed");
        },
    });

const swipeTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_swipe",
        title: "Swipe on widget",
        kind: "action",
        description:
            "Swipe from the center of a widget through userEvent.swipe, such as to turn a page: the swipe gestures of " +
            "the widget and its ancestors emit `swipe` with `velocityX` and `velocityY`. It fails when neither the " +
            "widget nor an ancestor has a swipe gesture that the pointer can trigger. To swipe an `AdwCarousel`, use " +
            "`gtkx_drag` in a session started with --headless.",
        inputSchema: swipeShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            await appRouter.sendToApp({ applicationId, pid }, "widget.swipe", params, { appTimeout });

            return textContent("Swiped");
        },
    });

const scrollTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_scroll",
        title: "Scroll widget",
        kind: "action",
        description:
            "Turn the mouse wheel over a widget through userEvent.scroll, at `atX` and `atY` in it or at its " +
            "center, to zoom a map or canvas, change a spin button or scroll a list. The scroll handlers of the " +
            "widget and its ancestors receive `x` and `y` as wheel notches, with the modifiers held by " +
            "`gtkx_press_keys`, so holding {Control} first zooms where an app zooms on Ctrl+wheel. An app that " +
            "zooms about the pointer may read it from where `gtkx_hover` last put it, so hover the same point " +
            "first. A scrolled window that no handler stopped, such as the one around a list, moves by `x` and " +
            "`y` pixels, where a real notch moves it by its page size to the power 2/3. In a session started with " +
            "--headless, a carousel, a terminal or another widget that handles scrolls itself receives whole " +
            "notches, not pixels. It fails when nothing on " +
            "the widget or its ancestors receives scrolls, and the result says when nothing handled the scroll, " +
            "as at the end of a list.",
        inputSchema: scrollShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            const result = await appRouter.sendToApp<ScrollResult>({ applicationId, pid }, "widget.scroll", params, {
                appTimeout,
            });

            return textContent(result.isHandled === false ? UNHANDLED_SCROLL : "Scrolled");
        },
    });

const slideTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_slide",
        title: "Slide slider",
        kind: "action",
        description:
            "Move a slider to `value` through userEvent.slide. A `GtkScale` or another `GtkRange` emits " +
            "`change-value`, as when its knob is dragged there, then `value-changed` once its value moves. Any other " +
            "widget that implements `GtkAccessibleRange`, such as a `GtkScrollbar`, a `GtkSpinButton`, a `GtkPaned` " +
            "or a slider of the app's own, sets its value as for an assistive technology. It fails when the widget has " +
            "no value a user can set, when `value` is outside the range, or when the widget is insensitive, and the " +
            "result says the value the widget ended at when it is not `value`, as when the range rounds it or the app " +
            "keeps a value of its own.",
        inputSchema: slideShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            const result = await appRouter.sendToApp<SlideResult>({ applicationId, pid }, "widget.slide", params, {
                appTimeout,
            });

            return textContent(slideText(params.value, result.value));
        },
    });

const zoomTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_zoom",
        title: "Zoom widget",
        kind: "action",
        description:
            "Pinch to zoom through userEvent.zoom, with the fingers around `x` and `y` in the widget or its center: " +
            "the zoom gestures of the widget and its ancestors emit `begin`, then `update` and `scale-changed` with " +
            "`scale`, then `end`, unless another gesture claims the fingers. It fails when neither the widget nor " +
            "an ancestor has a zoom gesture.",
        inputSchema: zoomShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            await appRouter.sendToApp({ applicationId, pid }, "widget.zoom", params, { appTimeout });

            return textContent("Zoomed");
        },
    });

const rotateTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_rotate",
        title: "Rotate widget",
        kind: "action",
        description:
            "Turn two fingers through userEvent.rotate, around `x` and `y` in the widget or its center: the rotate " +
            "gestures of the widget and its ancestors emit `begin`, then `update` and `angle-changed` with `angle` and " +
            "`deltaAngle`, then `end`, unless another gesture claims the fingers. It fails when neither the widget nor " +
            "an ancestor has a rotate gesture.",
        inputSchema: rotateShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            await appRouter.sendToApp({ applicationId, pid }, "widget.rotate", params, { appTimeout });

            return textContent("Rotated");
        },
    });

const dragAndDropTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_drag_and_drop",
        title: "Drag and drop",
        kind: "action",
        description:
            "Drag one widget onto another through userEvent.dragAndDrop, as a user moves a file from a list " +
            "onto a folder: the headless display's pointer presses on the source widget, drags and releases " +
            "at `x` and `y` in the target widget, or its center, and GTK runs the drag and the drop as it does " +
            "for a user. The drag sources of the source widget, or of its nearest ancestor that has one, " +
            "provide the content. Without one, the widget must drag itself, as the tabs of an `AdwTabBar` or a " +
            "`GtkNotebook`, the titles of a reorderable `GtkColumnView` and selected text do. To drop on a widget that shows only under a drag, such as the " +
            "page a sidebar item opens, call it with `hold` on the item, find the widget and call it again " +
            "without `sourceWidgetId`. It needs a session started with --headless, and fails when no drag " +
            "begins, neither the target nor an ancestor has a drop target, or the pointer cannot reach the " +
            "target, as when it is scrolled out of view or in a popover, which also ends a held drag. The " +
            "result says when no drop target took the drop.",
        inputSchema: dragAndDropShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            const result = await appRouter.sendToApp<DragAndDropResult>(
                { applicationId, pid },
                "widget.dragAndDrop",
                params,
                { appTimeout },
            );

            return textContent(dragAndDropText(result));
        },
    });

const fireEventTool = (appRouter: AppRouter): Tool =>
    defineTool({
        name: "gtkx_fire_event",
        title: "Fire event",
        kind: "action",
        description: "Emit a GObject signal on a widget. Use this for custom interactions.",
        inputSchema: fireEventShape,
        handler: async ({ applicationId, pid, appTimeout, ...params }) => {
            const result = await appRouter.sendToApp({ applicationId, pid }, "widget.fireEvent", params, {
                appTimeout,
            });

            return textContent(JSON.stringify(result, null, 2));
        },
    });

function buildInteractionTools(appRouter: AppRouter): Tool[] {
    return [
        clickTool(appRouter),
        hoverTool(appRouter),
        typeTool(appRouter),
        pressKeysTool(appRouter),
        pointerTool(appRouter),
        dragTool(appRouter),
        longPressTool(appRouter),
        swipeTool(appRouter),
        scrollTool(appRouter),
        slideTool(appRouter),
        zoomTool(appRouter),
        rotateTool(appRouter),
        dragAndDropTool(appRouter),
        fireEventTool(appRouter),
    ];
}

function buildTools(appRouter: AppRouter): Tool[] {
    return [...buildInspectionTools(appRouter), ...buildInteractionTools(appRouter)];
}

const registerTools = (
    mcpServer: McpServer,
    appRouter: AppRouter,
    provider: ReferenceProvider,
    settings: McpSettings,
): void => {
    const tools = selectTools([...buildTools(appRouter), ...buildReferenceTools(provider)], settings);

    if (tools.length === 0) {
        log.warn("no tools matched the configured filter; the server is registering none");
    }

    for (const tool of tools) {
        registerTool(mcpServer, tool);
    }
};

const stoppedServerError = (): Error => new Error("createMcpServer: a stopped server cannot be started again");
const wasStopRequested = (state: ServerLifecycle): boolean => state.isStopRequested;

function stopServer(state: ServerLifecycle): Promise<void> {
    if (state.shutdown !== null) {
        return state.shutdown;
    }

    state.isStopRequested = true;
    state.appRouter.dispose();
    const startup = state.startup;

    const shutdown = (async (): Promise<void> => {
        if (startup !== null) {
            await Promise.allSettled([startup]);
        }

        state.disconnectStdio?.();
        await state.socketServer.stop();
        await state.mcpServer.close();
        await state.referenceProvider.close();
    })();

    state.shutdown = shutdown;

    return shutdown;
}

function startServer(state: ServerLifecycle): Promise<void> {
    if (wasStopRequested(state)) {
        return Promise.reject(stoppedServerError());
    }

    if (state.startup !== null) {
        return state.startup;
    }

    const startup = (async (): Promise<void> => {
        try {
            await state.appRouter.listen().then(
                () => log.info(`socket server listening on ${state.socketPath}`),
                (error: unknown) => log.warn(errorMessage(error)),
            );

            if (wasStopRequested(state)) {
                return;
            }

            if (state.transport === undefined) {
                state.disconnectStdio = await connectStdio(state.mcpServer, () => stopServer(state));
            } else {
                await state.mcpServer.connect(state.transport);
            }
        } catch (error) {
            if (!wasStopRequested(state)) {
                state.isStopRequested = true;
                state.appRouter.dispose();
                await state.socketServer.stop();
                await state.mcpServer.close();
            }

            throw error;
        }
    })();

    state.startup = startup;

    return startup;
}

const createServerHandle = (server: ServerParts): McpServerHandle => {
    const state: ServerLifecycle = {
        ...server,
        disconnectStdio: undefined,
        isStopRequested: false,
        startup: null,
        shutdown: null,
    };

    return { start: () => startServer(state), stop: () => stopServer(state) };
};

/** Creates a server that can be started and stopped without owning the process lifecycle. */
const createMcpServer = (options: CreateMcpServerOptions): McpServerHandle => {
    const socketAddress = resolveMcpSocketAddress(options.socketPath);
    const socketPath = socketAddress.path;

    if (socketAddress.fallbackDirectory !== null) {
        log.warn(`MCP socket path exceeds the safe Unix byte budget; using private fallback ${socketPath}`);
    }

    const workingDirectory = (): string => options.cwd ?? process.cwd();
    const serverProjectRoot = (): string | undefined => findProjectRoot(workingDirectory());
    const registry = new ConnectionRegistry();
    const socketServer = new SocketServer(registry, socketAddress);

    const appRouter = new AppRouter(registry, {
        serverProjectRoot,
        isServerProject: (projectRoot) => resolveProjectRoot(projectRoot) === serverProjectRoot(),
        openSocket: () => socketServer.start(),
    });

    registry.addEventListener("error", logSocketError);

    appRouter.addEventListener("appRegistered", (event) => {
        const appInfo = (event as AppRegisteredEvent).detail;
        log.info(`app registered: ${appInfo.applicationId} (PID: ${String(appInfo.pid)})`);
    });

    appRouter.addEventListener("appUnregistered", (event) => {
        const appInfo = (event as AppUnregisteredEvent).detail;
        log.info(`app unregistered: ${appInfo.applicationId} (PID: ${String(appInfo.pid)})`);
    });

    const mcpServer = new McpServer({ name: "gtkx-mcp", version: options.version }, { instructions: INSTRUCTIONS });

    const referenceProvider = createReferenceProvider({
        getAppRoot: () => appRouter.getProjectRoot(),
        getWorkingDirectory: workingDirectory,
    });

    registerTools(mcpServer, appRouter, referenceProvider, options.settings ?? DEFAULT_SETTINGS);
    registerReferenceResources(mcpServer, referenceProvider);

    return createServerHandle({
        transport: options.transport,
        socketServer,
        mcpServer,
        appRouter,
        referenceProvider,
        socketPath,
    });
};

const configuredSettings = async (cwd: string): Promise<McpSettings> => {
    try {
        const { config } = await loadConfig(cwd, { defaultApplicationId: LIBRARY_APPLICATION_ID });

        return resolveMcpSettings(config);
    } catch (error) {
        if (configDependenciesFor(error).some((path) => existsSync(resolve(cwd, path)))) {
            throw error;
        }

        return DEFAULT_SETTINGS;
    }
};

const resolveSettings = async (options: ServerOptions): Promise<McpSettings> => {
    const configured = await configuredSettings(options.cwd ?? process.cwd());

    return {
        tools: options.tools ?? configured.tools,
        isReadOnly: options.isReadOnly ?? configured.isReadOnly,
    };
};

const splitPatterns = (values: string[]): string[] =>
    values
        .flatMap((value) => value.split(","))
        .map((value) => value.trim())
        .filter((value) => value.length > 0);

const parseServerArgs = (argv: string[]): ServerOptions => {
    const { values } = parseArgs({
        args: argv,
        options: {
            tools: { type: "string", multiple: true },
            "read-only": { type: "boolean" },
        },
        allowPositionals: false,
    });

    const tools = values.tools === undefined ? undefined : splitPatterns(values.tools);

    return {
        ...(tools !== undefined && { tools }),
        ...(values["read-only"] !== undefined && { isReadOnly: values["read-only"] }),
    };
};

async function main(options: ServerOptions = {}): Promise<McpServerHandle> {
    const settings = await resolveSettings(options);
    options.signal?.throwIfAborted();

    const server = createMcpServer({
        version,
        settings,
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        ...(options.socketPath === undefined ? {} : { socketPath: options.socketPath }),
        ...(options.transport === undefined ? {} : { transport: options.transport }),
    });

    const stop = (): void => {
        void server.stop().catch((error: unknown) => log.error(String(error)));
    };

    const disposeShutdown =
        options.signal === undefined ? installGracefulShutdown({ onSignal: () => server.stop() }) : undefined;

    options.signal?.addEventListener("abort", stop, { once: true });

    try {
        await server.start();
    } catch (error) {
        options.signal?.removeEventListener("abort", stop);
        disposeShutdown?.();
        throw error;
    }

    return {
        start: () => server.start(),
        stop: () => {
            options.signal?.removeEventListener("abort", stop);
            disposeShutdown?.();

            return server.stop();
        },
    };
}

export {
    createMcpServer,
    type CreateMcpServerOptions,
    type McpServerHandle,
    type ServerOptions,
    log,
    main,
    main as runMcpServer,
    parseServerArgs,
};
