import type { PointerInput } from "@gtkx/testing";
import * as Gtk from "@gtkx/gi/gtk";
import {
    invalidRequestError,
    methodNotFoundError,
    type ParamsSchema,
    type Result,
    type SerializedObject,
    type SerializedWidget,
    type ServerInitiatedMethod,
    type ServerRequestParams,
    ServerRequestParamsSchemas,
    widgetNotFoundError,
} from "@gtkx/mcp/internal";
import { errorMessage } from "@gtkx/utils";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { TestingModule } from "./testing-loader.js";
import type { WidgetRegistry } from "./widget-registry.js";
import { captureDisplay } from "./display-capture.js";
import { prepareDrag } from "./drag-and-drop.js";
import { serializeObject, type SerializeLimits, serializeWidget } from "./serialize-widget.js";
import { readWidgetProperties } from "./widget-properties.js";

type HandlerContext = {
    registry: WidgetRegistry;
    loadTesting: () => Promise<TestingModule>;
    reportUncaughtError: (cause: unknown) => void;
    isHeadless: boolean;
};

type ValidatedHandler = (ctx: HandlerContext, params: unknown) => Promise<Result>;
type Target = { testing: TestingModule; target: Gtk.Accessible };
type WidgetTarget = { testing: TestingModule; widget: Gtk.Widget };
type WidgetParams = { widgetId: string };
type TargetedHandler<Params, Found> = (ctx: HandlerContext, found: Found, params: Params) => Promise<Result>;
type QueryParams = ServerRequestParams<"widget.query">;
type ScreenshotParams = ServerRequestParams<"widget.screenshot">;
type Screenshot = { data: string; mimeType: string };
type QueryBy = QueryParams["by"];
type RangeBounds = { lower: number; upper: number };
type WindowQuery = (root: Gtk.Window) => Gtk.Accessible[];
type QueryRunner = (testing: TestingModule, params: QueryParams) => WindowQuery;

const HANDLERS: Record<ServerInitiatedMethod, ValidatedHandler> = {
    "app.getWindows": validated(ServerRequestParamsSchemas["app.getWindows"], ({ registry }) =>
        Promise.resolve({
            windows: registry.toplevels().map((window) => ({
                id: registry.getOrCreateId(window),
                title: window.getTitle(),
            })),
        }),
    ),
    "widget.getTree": validated(
        ServerRequestParamsSchemas["widget.getTree"],
        async ({ registry, loadTesting }, params) => {
            const testing = await loadTesting();
            const roots = params.rootId === undefined ? registry.toplevels() : [requireWidget(registry, params.rootId)];

            const options = {
                getId: (w: Gtk.Widget) => registry.getOrCreateId(w),
                shouldHighlight: false,
                ...(params.maxDepth !== undefined && { maxDepth: params.maxDepth }),
            };

            return { tree: roots.map((root) => testing.prettyAccessibleWidget(root, options)).join("\n") };
        },
    ),
    "widget.query": validated(ServerRequestParamsSchemas["widget.query"], handleQuery),
    "widget.getProps": targeted(
        ServerRequestParamsSchemas["widget.getProps"],
        ({ registry }, { testing, target }, params) =>
            Promise.resolve({
                ...(params.properties !== undefined && {
                    properties: readWidgetProperties(target, params.properties, { registry, testing }),
                }),
                ...serializeTarget(registry, testing, target, params),
            }),
    ),
    "widget.click": targeted(
        ServerRequestParamsSchemas["widget.click"],
        async (ctx, { testing, target }, { x, y, count, pointerType }) => {
            const { isHandled } = await interact(ctx, testing, () =>
                testing.userEventReports.click(target, { x, y, count, pointerType }),
            );

            return { success: true, isHandled };
        },
    ),
    "widget.hover": targeted(ServerRequestParamsSchemas["widget.hover"], async (ctx, { testing, target }, { x, y }) => {
        await interact(ctx, testing, () => testing.userEvent.hover(target, { x, y }));

        return { success: true };
    }),
    "widget.type": widgetTargeted(
        ServerRequestParamsSchemas["widget.type"],
        async (ctx, { testing, widget }, params) => {
            const held = testing.userEventReports.heldModifiers();

            if (held.length > 0) {
                throw new Error(heldModifiersTypingError(held));
            }

            await interact(ctx, testing, async () => {
                if (params.clear) {
                    await testing.userEvent.clear(widget);
                }

                await testing.userEvent.type(widget, params.text.replaceAll("{", "{{"));
            });

            return { success: true };
        },
    ),
    "widget.pressKeys": validated(ServerRequestParamsSchemas["widget.pressKeys"], async (ctx, params) => {
        const testing = await ctx.loadTesting();
        const widget = params.widgetId === undefined ? null : requireWidget(ctx.registry, params.widgetId);
        const ancestor = widget === null ? null : focusableAncestor(widget);

        const { unhandledKeys, keyWidget } = await interact(ctx, testing, () =>
            widget === null
                ? testing.userEventReports.keyboard(params.keys)
                : testing.userEventReports.keyboard(widget, params.keys),
        );

        const heldModifiers = testing.userEventReports.heldModifiers();

        return {
            success: true,
            unhandledKeys,
            ...(heldModifiers.length > 0 && { heldModifiers }),
            ...(widget !== null &&
                isMisdirected(widget, keyWidget, ancestor) && {
                    keyWidgetId: ctx.registry.getOrCreateId(keyWidget),
                    ...(ancestor !== null && { focusableAncestorId: ctx.registry.getOrCreateId(ancestor) }),
                }),
        };
    }),
    "widget.pointer": targeted(
        ServerRequestParamsSchemas["widget.pointer"],
        async (ctx, { testing, target }, { input, x, y }) => {
            await interact(ctx, testing, () => testing.userEvent.pointer(target, input as PointerInput, { x, y }));

            return { success: true };
        },
    ),
    "widget.drag": targeted(
        ServerRequestParamsSchemas["widget.drag"],
        async (ctx, { testing, target }, { dx, dy, button, startX, startY, steps, offsets, pointerType }) => {
            await interact(ctx, testing, () =>
                testing.userEvent.drag(target, dx, dy, { button, startX, startY, steps, offsets, pointerType }),
            );

            return { success: true };
        },
    ),
    "widget.longPress": targeted(
        ServerRequestParamsSchemas["widget.longPress"],
        async (ctx, { testing, target }, { x, y, pointerType }) => {
            await interact(ctx, testing, () => testing.userEvent.longPress(target, x, y, { pointerType }));

            return { success: true };
        },
    ),
    "widget.swipe": targeted(
        ServerRequestParamsSchemas["widget.swipe"],
        async (ctx, { testing, target }, { velocityX, velocityY, pointerType }) => {
            await interact(ctx, testing, () => testing.userEvent.swipe(target, velocityX, velocityY, { pointerType }));

            return { success: true };
        },
    ),
    "widget.scroll": targeted(
        ServerRequestParamsSchemas["widget.scroll"],
        async (ctx, { testing, target }, { x, y, atX, atY }) => {
            const { isHandled } = await interact(ctx, testing, () =>
                testing.userEventReports.scroll(target, { x, y }, { x: atX, y: atY }),
            );

            return { success: true, isHandled };
        },
    ),
    "widget.zoom": targeted(
        ServerRequestParamsSchemas["widget.zoom"],
        async (ctx, { testing, target }, { scale, x, y }) => {
            await interact(ctx, testing, () => testing.userEvent.zoom(target, scale, { x, y }));

            return { success: true };
        },
    ),
    "widget.rotate": targeted(
        ServerRequestParamsSchemas["widget.rotate"],
        async (ctx, { testing, target }, { angle, deltaAngle, x, y }) => {
            await interact(ctx, testing, () => testing.userEvent.rotate(target, angle, deltaAngle, { x, y }));

            return { success: true };
        },
    ),
    "widget.slide": widgetTargeted(
        ServerRequestParamsSchemas["widget.slide"],
        async (ctx, { testing, widget }, { value }) => {
            const { lower, upper } = getRangeBounds(testing, widget);

            if (value < lower || value > upper) {
                throw new Error(
                    `${String(value)} is outside the range of the ${testing.getTypeTag(widget)}, which goes from ` +
                        `${String(lower)} to ${String(upper)}.`,
                );
            }

            await interact(ctx, testing, () => testing.userEvent.slide(widget, value));

            return { success: true, value: getSlidValue(testing, widget, value) };
        },
    ),
    "widget.dragAndDrop": validated(
        ServerRequestParamsSchemas["widget.dragAndDrop"],
        async (ctx, { sourceWidgetId, targetWidgetId, x, y, hold }) => {
            if (!ctx.isHeadless) {
                throw new Error(
                    "Only a session started with --headless can drag and drop, because a drag moves the display's " +
                        "pointer, and this one draws on your desktop.",
                );
            }

            const testing = await ctx.loadTesting();
            const source = sourceWidgetId === undefined ? null : requireTarget(ctx.registry, testing, sourceWidgetId);
            const target = requireTarget(ctx.registry, testing, targetWidgetId);
            const outcome = await interact(ctx, testing, prepareDrag(testing, source, target, { x, y, hold }));

            return { success: true, ...outcome };
        },
    ),
    "widget.fireEvent": widgetTargeted(
        ServerRequestParamsSchemas["widget.fireEvent"],
        async (ctx, { testing, widget }, params) => {
            const signalArgs = (params.args ?? []).map(extractSignalArg);
            const isRealized = widget.getRealized();
            const isMapped = widget.getMapped();
            const isSensitive = widget.isSensitive();
            await interact(ctx, testing, () => testing.fireEvent(widget, params.signal, ...signalArgs));

            return {
                signal: params.signal,
                isRealized,
                isMapped,
                isSensitive,
                note: emissionNote(isRealized, isMapped),
            };
        },
    ),
    "widget.screenshot": validated(ServerRequestParamsSchemas["widget.screenshot"], handleScreenshot),
};

const QUERY_RUNNERS: Record<QueryBy, QueryRunner> = {
    role: runRoleQuery,
    text: runTextQuery,
    name: runNameQuery,
    labelText: runLabelTextQuery,
};

const SEARCHED_BY: Record<QueryBy, string> = {
    role: "the accessible role, narrowed by any options given",
    text: "the text the widget renders",
    name:
        'the widget name (gtk_widget_get_name, which reports the GType name such as "GtkButton" when no name ' +
        "was set), the accessible name, the accessible label, and the text the widget renders",
    labelText: "the accessible label, the labelled-by relation, and the label whose mnemonic targets the widget",
};

function validated<Params>(
    schema: ParamsSchema<Params>,
    handler: (ctx: HandlerContext, params: Params) => Promise<Result>,
): ValidatedHandler {
    return (ctx, params) => {
        const parsed = schema.safeParse(params ?? {});

        if (!parsed.success) {
            throw invalidRequestError(parsed.error.message);
        }

        return handler(ctx, parsed.data);
    };
}

function targeted<Params extends WidgetParams>(
    schema: ParamsSchema<Params>,
    handler: TargetedHandler<Params, Target>,
): ValidatedHandler {
    return validated(schema, async (ctx, params) => {
        const testing = await ctx.loadTesting();

        return handler(ctx, { testing, target: requireTarget(ctx.registry, testing, params.widgetId) }, params);
    });
}

function widgetTargeted<Params extends WidgetParams>(
    schema: ParamsSchema<Params>,
    handler: TargetedHandler<Params, WidgetTarget>,
): ValidatedHandler {
    return validated(schema, async (ctx, params) => {
        const testing = await ctx.loadTesting();

        return handler(ctx, { testing, widget: requireWidget(ctx.registry, params.widgetId) }, params);
    });
}

const requireTarget = (registry: WidgetRegistry, testing: TestingModule, widgetId: string): Gtk.Accessible => {
    const exposed = registry.getExposed(widgetId);

    if (exposed === undefined) {
        return requireWidget(registry, widgetId);
    }

    if (!testing.exposedAccessibles(exposed.widget).some((object) => object === exposed.object)) {
        throw widgetNotFoundError(widgetId);
    }

    return exposed.object;
};

const requireWidget = (registry: WidgetRegistry, widgetId: string): Gtk.Widget => {
    const exposed = registry.getExposed(widgetId);

    if (exposed !== undefined) {
        throw invalidRequestError(
            `ID "${widgetId}" is an accessible object that is not a widget. Use widget ID ` +
                `"${registry.getOrCreateId(exposed.widget)}", the widget that exposes it.`,
        );
    }

    const widget = registry.get(widgetId);

    if (!widget) {
        throw widgetNotFoundError(widgetId);
    }

    return widget;
};

const serializeTarget = (
    registry: WidgetRegistry,
    testing: TestingModule,
    target: Gtk.Accessible,
    limits: SerializeLimits,
): SerializedObject | SerializedWidget => {
    const resolveId = (accessible: Gtk.Accessible): string => registry.getOrCreateId(accessible);

    if (target instanceof Gtk.Widget) {
        return serializeWidget(target, resolveId, testing, limits);
    }

    const widget = testing.owningWidget(target);

    if (widget !== null) {
        registry.registerExposed({ object: target, widget });
    }

    return serializeObject(target, resolveId, testing, limits);
};

const isFocusable = (widget: Gtk.Widget): boolean => widget.getFocusable() && widget.getCanFocus();

const canTakeFocus = (widget: Gtk.Widget): boolean => {
    const delegate = widget instanceof Gtk.Editable ? widget.getDelegate() : null;

    return isFocusable(widget) || (delegate !== null && isFocusable(delegate));
};

const focusableAncestor = (widget: Gtk.Widget): Gtk.Widget | null => {
    for (let parent = widget.getParent(); parent !== null; parent = parent.getParent()) {
        if (parent instanceof Gtk.Window) {
            return null;
        }

        if (canTakeFocus(parent)) {
            return parent;
        }
    }

    return null;
};

const isMisdirected = (widget: Gtk.Widget, keyWidget: Gtk.Widget, ancestor: Gtk.Widget | null): boolean =>
    !canTakeFocus(widget) && keyWidget !== widget && !keyWidget.isAncestor(widget) && keyWidget !== ancestor;

const collectedErrors = (cause: unknown): unknown[] => (cause instanceof AggregateError ? cause.errors : [cause]);

const withPointerTargetId = (registry: WidgetRegistry, testing: TestingModule, cause: unknown): unknown => {
    const target = testing.getPointerTarget(cause);

    if (target === null) {
        return cause;
    }

    return new Error(`${errorMessage(cause)}. Its widget ID is "${registry.getOrCreateId(target)}".`, { cause });
};

const getRangeBounds = (testing: TestingModule, widget: Gtk.Widget): RangeBounds => {
    if (widget instanceof Gtk.Range) {
        const adjustment = widget.getAdjustment();

        return { lower: adjustment.getLower(), upper: adjustment.getUpper() - adjustment.getPageSize() };
    }

    return {
        lower: testing.readAccessibleNumber(widget, Gtk.AccessibleProperty.VALUE_MIN) ?? -Infinity,
        upper: testing.readAccessibleNumber(widget, Gtk.AccessibleProperty.VALUE_MAX) ?? Infinity,
    };
};

const getSlidValue = (testing: TestingModule, widget: Gtk.Widget, requested: number): number => {
    if (widget instanceof Gtk.Range) {
        return widget.getValue();
    }

    return testing.isWidgetValueMatch(widget, "now", requested)
        ? requested
        : (testing.readAccessibleNumber(widget, Gtk.AccessibleProperty.VALUE_NOW) ?? requested);
};

const heldModifiersTypingError = (held: string[]): string =>
    `${held.join(" and ")} ${held.length === 1 ? "is" : "are"} still held from an earlier gtkx_press_keys call, so ` +
    "typing would press each key as a shortcut instead of entering text. Release " +
    `${held.length === 1 ? "it" : "them"} first with gtkx_press_keys \`${held.map((name) => `{/${name}}`).join("")}\`.`;

const interact = async <T>(ctx: HandlerContext, testing: TestingModule, run: () => Promise<T>): Promise<T> => {
    try {
        return await run();
    } catch (cause) {
        if (testing.isUsageError(cause)) {
            throw withPointerTargetId(ctx.registry, testing, cause);
        }

        const errors = collectedErrors(cause);

        for (const error of errors) {
            ctx.reportUncaughtError(error);
        }

        if (!testing.isUncaughtError(cause)) {
            throw cause;
        }

        throw new Error(errors.map(errorMessage).join("\n"), { cause });
    }
};

const extractSignalArg = (arg: unknown): unknown => {
    const isTypedArg = typeof arg === "object" && arg !== null && "type" in arg && "value" in arg;

    return isTypedArg ? (arg as { value: unknown }).value : arg;
};

const emissionNote = (isRealized: boolean, isMapped: boolean): string => {
    if (isRealized && isMapped) {
        return (
            "The signal was emitted. Default handlers that animate, such as a button activate, settle " +
            "asynchronously, so read the widget again rather than assuming the effect is done."
        );
    }

    return (
        "The signal was emitted on a widget that is not realized and mapped, so a default handler that " +
        "requires a drawn widget does nothing. Present the containing window or open the containing " +
        "popover first, then fire the signal again."
    );
};

const resolveRole = (value: string | number): Gtk.AccessibleRole | undefined => {
    if (typeof value === "number") {
        return value;
    }

    const resolved = Gtk.AccessibleRole[value.toUpperCase() as keyof typeof Gtk.AccessibleRole];

    return typeof resolved === "number" ? resolved : undefined;
};

function runRoleQuery(testing: TestingModule, params: QueryParams): WindowQuery {
    const roleValue = resolveRole(params.value);

    if (roleValue === undefined) {
        throw invalidRequestError(
            `Unknown accessible role "${String(params.value)}"; use the lowercase role shown in the ` +
                'widget tree, e.g. "button", "list", "list_item", or "checkbox".',
        );
    }

    const type = params.options?.nonWidgets === true ? Gtk.Accessible : Gtk.Widget;

    return (root) => testing.queryAllByRole(root, roleValue, { ...params.options, as: type });
}

function runTextQuery(testing: TestingModule, params: QueryParams): WindowQuery {
    return (root) => testing.queryAllByText(root, String(params.value), params.options);
}

function runLabelTextQuery(testing: TestingModule, params: QueryParams): WindowQuery {
    return (root) => testing.queryAllByLabelText(root, String(params.value), params.options);
}

function runAccessibleNameQuery(testing: TestingModule, params: QueryParams): WindowQuery {
    const options = { exact: params.options?.exact, name: String(params.value) };

    return (root) => {
        const isMatch = testing.buildRoleMatcher(options);
        const roles = testing.getRoles(root);
        const labelRole = testing.formatRole(Gtk.AccessibleRole.LABEL);
        const labels = roles.get(labelRole) ?? [];
        roles.delete(labelRole);

        return [...roles.values(), labels].flat().filter(isMatch);
    };
}

function runNameQuery(testing: TestingModule, params: QueryParams): WindowQuery {
    const byAccessibleName = runAccessibleNameQuery(testing, params);
    const byLabel = runLabelTextQuery(testing, params);
    const byText = runTextQuery(testing, params);

    return (root) => [
        ...testing.queryAllByName(root, String(params.value), params.options),
        ...byAccessibleName(root),
        ...byLabel(root),
        ...byText(root),
    ];
}

const emptyQueryHint = (params: QueryParams): string =>
    `Nothing matched by:"${params.by}" value:"${String(params.value)}", which compared ${SEARCHED_BY[params.by]}. ` +
    'Call gtkx_get_widget_tree to see what is mounted; by:"name" is the widest match, by:"role" accepts ' +
    "options.name to match the accessible name of a known role and options.nonWidgets to search the objects that are " +
    "not widgets, such as a label's links, and options.exact: false matches part of the text in any case.";

async function handleQuery({ registry, loadTesting }: HandlerContext, params: QueryParams): Promise<Result> {
    const testing = await loadTesting();
    const query = QUERY_RUNNERS[params.by](testing, params);

    const matchToplevels = (): Gtk.Accessible[] => {
        const matches = new Set(registry.toplevels().flatMap(query));

        if (matches.size === 0) {
            throw new Error(emptyQueryHint(params));
        }

        return [...matches];
    };

    const matches = await testing
        .waitFor(matchToplevels, { timeout: params.options?.timeout })
        .catch((): Gtk.Accessible[] => []);

    return {
        widgets: matches.map((match) => serializeTarget(registry, testing, match, { maxDepth: 0 })),
        searched: SEARCHED_BY[params.by],
        ...(matches.length === 0 && { hint: emptyQueryHint(params) }),
    };
}

const defaultScreenshotTarget = (registry: WidgetRegistry): Gtk.Widget => {
    const shown = registry.toplevels().filter((window) => window.getMapped());
    const toplevel = shown.find((window) => window.isActive()) ?? shown[0];

    if (!toplevel) {
        throw new Error("No window is shown to take a screenshot of");
    }

    return toplevel;
};

const captureWindow = async (
    { registry, loadTesting }: HandlerContext,
    params: ScreenshotParams,
): Promise<Screenshot> => {
    const testing = await loadTesting();
    const target = params.windowId ? requireWidget(registry, params.windowId) : defaultScreenshotTarget(registry);
    const { data, mimeType } = await testing.screenshot(target, { path: params.path });

    return { data, mimeType };
};

const captureHeadlessDisplay = async (
    { isHeadless }: HandlerContext,
    params: ScreenshotParams,
): Promise<Screenshot> => {
    if (params.windowId !== undefined) {
        throw invalidRequestError("Pass windowId to capture one window or display to capture the display, not both.");
    }

    if (!isHeadless) {
        throw new Error(
            "Only a session started with --headless can capture its whole display, and this one draws on your " +
                "desktop. Leave display unset to capture a window instead.",
        );
    }

    const png = await captureDisplay();

    if (params.path) {
        mkdirSync(dirname(params.path), { recursive: true });
        writeFileSync(params.path, png);
    }

    return { data: png.toString("base64"), mimeType: "image/png" };
};

async function handleScreenshot(ctx: HandlerContext, params: ScreenshotParams): Promise<Result> {
    const result =
        params.display === true ? await captureHeadlessDisplay(ctx, params) : await captureWindow(ctx, params);

    return params.path ? { ...result, savedPath: params.path } : result;
}

const isServerInitiatedMethod = (method: string): method is ServerInitiatedMethod =>
    Object.hasOwn(ServerRequestParamsSchemas, method);

const dispatch = async (method: string, params: unknown, ctx: HandlerContext): Promise<Result> => {
    if (!isServerInitiatedMethod(method)) {
        throw methodNotFoundError(method);
    }

    return HANDLERS[method](ctx, params);
};

export { dispatch };
