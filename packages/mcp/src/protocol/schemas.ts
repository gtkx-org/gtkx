import { z } from "zod";

type SerializedWidget = {
    id: string;
    type: string;
    role: string;
    name: string | null;
    description?: string | undefined;
    text: string | null;
    isSensitive: boolean;
    isVisible: boolean;
    checked?: boolean | undefined;
    pressed?: boolean | undefined;
    selected?: boolean | undefined;
    expanded?: boolean | undefined;
    busy?: boolean | undefined;
    invalid?: boolean | undefined;
    required?: boolean | undefined;
    cssClasses: string[];
    children: SerializedWidget[];
    hiddenChildren?: number;
};

type SerializedObject = Omit<
    SerializedWidget,
    "isSensitive" | "isVisible" | "cssClasses" | "children" | "hiddenChildren"
>;

type SerializedProperty = {
    type: string;
    value: string | number | boolean | string[] | null;
    widgetId?: string;
    note?: string;
};

type AppInfo = z.output<typeof RegisterParamsSchema>;
type AppTarget = { applicationId?: string | undefined; pid?: number | undefined };

type ServerRequestParams<Method extends keyof typeof ServerRequestParamsSchemas> = z.infer<
    (typeof ServerRequestParamsSchemas)[Method]
>;

type ParamsSchema<Output> = z.ZodType<Output>;
type ServerInitiatedMethod = keyof typeof ServerRequestParamsSchemas;

const RegisterParamsSchema: z.ZodObject<{
    applicationId: z.ZodString;
    pid: z.ZodNumber;
    projectRoot: z.ZodOptional<z.ZodString>;
}> = z.object({
    applicationId: z.string(),
    pid: z.number(),
    projectRoot: z.string().optional(),
});

const emptyParams: z.ZodObject<Record<string, never>> = z.object({});

const widgetPointParams: z.ZodObject<{
    widgetId: z.ZodString;
    x: z.ZodOptional<z.ZodNumber>;
    y: z.ZodOptional<z.ZodNumber>;
}> = z.object({ widgetId: z.string(), x: z.number().optional(), y: z.number().optional() });

const pointerTypeParam: z.ZodOptional<z.ZodEnum<{ mouse: "mouse"; touch: "touch" }>> = z
    .enum(["mouse", "touch"])
    .optional();

const clickParams: z.ZodObject<{
    widgetId: z.ZodString;
    x: z.ZodOptional<z.ZodNumber>;
    y: z.ZodOptional<z.ZodNumber>;
    count: z.ZodOptional<z.ZodNumber>;
    pointerType: typeof pointerTypeParam;
}> = widgetPointParams.extend({
    count: z.number().int().min(1).max(3).optional(),
    pointerType: pointerTypeParam,
});

const longPressParams: z.ZodObject<{
    widgetId: z.ZodString;
    x: z.ZodOptional<z.ZodNumber>;
    y: z.ZodOptional<z.ZodNumber>;
    pointerType: typeof pointerTypeParam;
}> = widgetPointParams.extend({ pointerType: pointerTypeParam });

const DEFAULT_SUBTREE_DEPTH = 8;
const DEFAULT_TEXT_LENGTH = 1000;
const RECONNECT_DELAY_MS = 2000;
const MAX_SUBTREE_WIDGETS = 30;

const widgetPropsParams: z.ZodObject<{
    widgetId: z.ZodString;
    properties: z.ZodOptional<z.ZodArray<z.ZodString>>;
    maxDepth: z.ZodOptional<z.ZodNumber>;
    maxTextLength: z.ZodOptional<z.ZodNumber>;
}> = z.object({
    widgetId: z.string(),
    properties: z.array(z.string()).optional(),
    maxDepth: z.number().int().nonnegative().optional(),
    maxTextLength: z.number().int().nonnegative().optional(),
});

const treeParams: z.ZodObject<{ rootId: z.ZodOptional<z.ZodString>; maxDepth: z.ZodOptional<z.ZodNumber> }> = z.object({
    rootId: z.string().optional(),
    maxDepth: z.number().int().nonnegative().optional(),
});

const queryOptionsSchema: z.ZodObject<
    {
        name: z.ZodOptional<z.ZodString>;
        exact: z.ZodOptional<z.ZodBoolean>;
        checked: z.ZodOptional<z.ZodBoolean>;
        pressed: z.ZodOptional<z.ZodBoolean>;
        selected: z.ZodOptional<z.ZodBoolean>;
        expanded: z.ZodOptional<z.ZodBoolean>;
        busy: z.ZodOptional<z.ZodBoolean>;
        nonWidgets: z.ZodOptional<z.ZodBoolean>;
        timeout: z.ZodOptional<z.ZodNumber>;
    },
    z.core.$strict
> = z.strictObject({
    name: z.string().optional().describe('With by:"role", the accessible name the widget must also have.'),
    exact: z
        .boolean()
        .optional()
        .describe(
            "When true (the default), the value and name must match whole and case-sensitively; when false, " +
                "they match case-insensitively as substrings.",
        ),
    checked: z
        .boolean()
        .optional()
        .describe(
            'With by:"role", the checked state the widget must have, such as a check button or a switch; a mixed ' +
                "check button matches neither value.",
        ),
    pressed: z
        .boolean()
        .optional()
        .describe('With by:"role", whether the toggle button must be active; other widgets match neither value.'),
    selected: z
        .boolean()
        .optional()
        .describe('With by:"role", the selected state the row, list item, grid cell, option or tree item must have.'),
    expanded: z
        .boolean()
        .optional()
        .describe('With by:"role", the expanded state the expander or tree expander must have.'),
    busy: z
        .boolean()
        .optional()
        .describe('With by:"role", the busy state the widget must have; a widget without one matches false.'),
    nonWidgets: z
        .boolean()
        .optional()
        .describe(
            'With by:"role", whether to also find the accessible objects that widgets expose and that are not widgets, ' +
                "such as the links of a label, the pages of a stack and the items a widget draws itself.",
        ),
    timeout: z
        .number()
        .nonnegative()
        .optional()
        .describe("Milliseconds to keep retrying while nothing matches (default: 1000)."),
});

const queryParams: z.ZodObject<{
    by: z.ZodEnum<{ role: "role"; text: "text"; name: "name"; labelText: "labelText" }>;
    value: z.ZodUnion<[z.ZodString, z.ZodNumber]>;
    options: z.ZodOptional<typeof queryOptionsSchema>;
}> = z.object({
    by: z.enum(["role", "text", "name", "labelText"]),
    value: z.union([z.string(), z.number()]),
    options: queryOptionsSchema.optional(),
});

const typeParams: z.ZodObject<{ widgetId: z.ZodString; text: z.ZodString; clear: z.ZodOptional<z.ZodBoolean> }> =
    z.object({ widgetId: z.string(), text: z.string(), clear: z.boolean().optional() });

const pressKeysParams: z.ZodObject<{ widgetId: z.ZodOptional<z.ZodString>; keys: z.ZodString }> = z.object({
    widgetId: z.string().optional(),
    keys: z.string(),
});

const pointerParams: z.ZodObject<{
    widgetId: z.ZodString;
    input: z.ZodString;
    x: z.ZodOptional<z.ZodNumber>;
    y: z.ZodOptional<z.ZodNumber>;
}> = z.object({ widgetId: z.string(), input: z.string(), x: z.number().optional(), y: z.number().optional() });

const dragOffsetSchema: z.ZodObject<{ x: z.ZodNumber; y: z.ZodNumber }> = z.object({ x: z.number(), y: z.number() });

const dragParams: z.ZodObject<{
    widgetId: z.ZodString;
    dx: z.ZodNumber;
    dy: z.ZodNumber;
    button: z.ZodOptional<z.ZodNumber>;
    startX: z.ZodOptional<z.ZodNumber>;
    startY: z.ZodOptional<z.ZodNumber>;
    steps: z.ZodOptional<z.ZodNumber>;
    offsets: z.ZodOptional<z.ZodArray<typeof dragOffsetSchema>>;
    pointerType: typeof pointerTypeParam;
}> = z.object({
    widgetId: z.string(),
    dx: z.number(),
    dy: z.number(),
    button: z.number().int().positive().optional(),
    startX: z.number().optional(),
    startY: z.number().optional(),
    steps: z.number().int().positive().optional(),
    offsets: z.array(dragOffsetSchema).optional(),
    pointerType: pointerTypeParam,
});

const swipeParams: z.ZodObject<{
    widgetId: z.ZodString;
    velocityX: z.ZodNumber;
    velocityY: z.ZodNumber;
    pointerType: typeof pointerTypeParam;
}> = z.object({
    widgetId: z.string(),
    velocityX: z.number(),
    velocityY: z.number(),
    pointerType: pointerTypeParam,
});

const scrollParams: z.ZodObject<{
    widgetId: z.ZodString;
    x: z.ZodOptional<z.ZodNumber>;
    y: z.ZodOptional<z.ZodNumber>;
    atX: z.ZodOptional<z.ZodNumber>;
    atY: z.ZodOptional<z.ZodNumber>;
}> = z.object({
    widgetId: z.string(),
    x: z.number().optional(),
    y: z.number().optional(),
    atX: z.number().optional(),
    atY: z.number().optional(),
});

const zoomParams: z.ZodObject<{
    widgetId: z.ZodString;
    scale: z.ZodNumber;
    x: z.ZodOptional<z.ZodNumber>;
    y: z.ZodOptional<z.ZodNumber>;
}> = z.object({
    widgetId: z.string(),
    scale: z.number().positive(),
    x: z.number().optional(),
    y: z.number().optional(),
});

const rotateParams: z.ZodObject<{
    widgetId: z.ZodString;
    angle: z.ZodNumber;
    deltaAngle: z.ZodOptional<z.ZodNumber>;
    x: z.ZodOptional<z.ZodNumber>;
    y: z.ZodOptional<z.ZodNumber>;
}> = z.object({
    widgetId: z.string(),
    angle: z.number(),
    deltaAngle: z.number().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
});

const slideParams: z.ZodObject<{ widgetId: z.ZodString; value: z.ZodNumber }> = z.object({
    widgetId: z.string(),
    value: z.number(),
});

const dragAndDropParams: z.ZodObject<{
    sourceWidgetId: z.ZodOptional<z.ZodString>;
    targetWidgetId: z.ZodString;
    x: z.ZodOptional<z.ZodNumber>;
    y: z.ZodOptional<z.ZodNumber>;
    hold: z.ZodOptional<z.ZodBoolean>;
}> = z.object({
    sourceWidgetId: z.string().optional(),
    targetWidgetId: z.string(),
    x: z.number().optional(),
    y: z.number().optional(),
    hold: z.boolean().optional(),
});

const fireEventParams: z.ZodObject<{
    widgetId: z.ZodString;
    signal: z.ZodString;
    args: z.ZodOptional<z.ZodArray<z.ZodUnknown>>;
}> = z.object({ widgetId: z.string(), signal: z.string(), args: z.array(z.unknown()).optional() });

const screenshotParams: z.ZodObject<{
    windowId: z.ZodOptional<z.ZodString>;
    display: z.ZodOptional<z.ZodBoolean>;
    path: z.ZodOptional<z.ZodString>;
}> = z.object({
    windowId: z.string().optional(),
    display: z.boolean().optional(),
    path: z.string().optional(),
});

const ServerRequestParamsSchemas: {
    "app.getWindows": typeof emptyParams;
    "widget.getTree": typeof treeParams;
    "widget.query": typeof queryParams;
    "widget.getProps": typeof widgetPropsParams;
    "widget.click": typeof clickParams;
    "widget.hover": typeof widgetPointParams;
    "widget.type": typeof typeParams;
    "widget.pressKeys": typeof pressKeysParams;
    "widget.pointer": typeof pointerParams;
    "widget.drag": typeof dragParams;
    "widget.longPress": typeof longPressParams;
    "widget.swipe": typeof swipeParams;
    "widget.scroll": typeof scrollParams;
    "widget.zoom": typeof zoomParams;
    "widget.rotate": typeof rotateParams;
    "widget.slide": typeof slideParams;
    "widget.dragAndDrop": typeof dragAndDropParams;
    "widget.fireEvent": typeof fireEventParams;
    "widget.screenshot": typeof screenshotParams;
} = {
    "app.getWindows": emptyParams,
    "widget.getTree": treeParams,
    "widget.query": queryParams,
    "widget.getProps": widgetPropsParams,
    "widget.click": clickParams,
    "widget.hover": widgetPointParams,
    "widget.type": typeParams,
    "widget.pressKeys": pressKeysParams,
    "widget.pointer": pointerParams,
    "widget.drag": dragParams,
    "widget.longPress": longPressParams,
    "widget.swipe": swipeParams,
    "widget.scroll": scrollParams,
    "widget.zoom": zoomParams,
    "widget.rotate": rotateParams,
    "widget.slide": slideParams,
    "widget.dragAndDrop": dragAndDropParams,
    "widget.fireEvent": fireEventParams,
    "widget.screenshot": screenshotParams,
};

export {
    DEFAULT_SUBTREE_DEPTH,
    DEFAULT_TEXT_LENGTH,
    RECONNECT_DELAY_MS,
    MAX_SUBTREE_WIDGETS,
    RegisterParamsSchema,
    widgetPointParams,
    clickParams,
    longPressParams,
    widgetPropsParams,
    treeParams,
    queryParams,
    typeParams,
    pressKeysParams,
    pointerParams,
    dragParams,
    swipeParams,
    scrollParams,
    zoomParams,
    rotateParams,
    slideParams,
    dragAndDropParams,
    fireEventParams,
    screenshotParams,
    ServerRequestParamsSchemas,
    type SerializedObject,
    type SerializedWidget,
    type SerializedProperty,
    type AppInfo,
    type AppTarget,
    type ServerRequestParams,
    type ParamsSchema,
    type ServerInitiatedMethod,
};
