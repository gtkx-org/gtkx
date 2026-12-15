import { PROVIDED_OBJECTS } from "@gtkx/config/elements";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { TYPE_INVALID, typeFromName, typeIsA } from "@gtkx/runtime";
import { constructFitted, getExactWrapperClass } from "@gtkx/runtime/internal";
import { createLogger, type Logger, pickBy } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";
import type { Props } from "./registry.js";
import { type TypeInfo, typeInfoFor } from "./metadata.js";
import {
    type ContentKind,
    createElementNode,
    createLazyNode,
    type Dispatch,
    type ElementNode,
    type LazyNode,
} from "./node.js";
import { ELEMENTS } from "./registry.js";

type WidgetConstructor = new (props: Props) => GObject.Object;
type ContentType = { kind: ContentKind; type: bigint };

const CONTENT_TYPE_NAMES: { kind: ContentKind; name: string }[] = [
    { kind: "label", name: "GtkLabel" },
    { kind: "buffer", name: "GtkTextBuffer" },
    { kind: "tag", name: "GtkTextTag" },
    { kind: "anchor", name: "GtkTextChildAnchor" },
];

const log: Logger = createLogger("react");
const getContentTypes = createContentTypeCache();
const contentKinds: Map<bigint, ContentKind | null> = new Map();

function createContentTypeCache(): () => ContentType[] {
    let cached: ContentType[] | null = null;

    return () => {
        cached ??= CONTENT_TYPE_NAMES.map((entry) => ({ kind: entry.kind, type: typeFromName(entry.name) }));

        return cached;
    };
}

const findContentKind = (type: bigint): ContentKind | null => {
    for (const entry of getContentTypes()) {
        if (entry.type !== TYPE_INVALID && typeIsA(type, entry.type)) {
            return entry.kind;
        }
    }

    return null;
};

const contentKindFor = (type: bigint): ContentKind | null => contentKinds.getOrInsertComputed(type, findContentKind);

const APPLIED_AFTER_CONSTRUCTION = new Set(["cssClasses", "visible"]);

/** Whether GTK lets only one widget hold `value`: a widget has one parent, and a layout manager lays out one widget. */
const belongsToOneWidget = (value: unknown): boolean =>
    value instanceof Gtk.Widget || value instanceof Gtk.LayoutManager;

/**
 * The props an object of `info`'s type is constructed with. A widget or layout manager waits for the element's commit
 * unless only construction takes it, so a render React abandons leaves it free for the render React tries next.
 */
const constructInput = (info: TypeInfo, props: Props): Props =>
    pickBy(
        props,
        (value, name) =>
            value !== undefined &&
            !APPLIED_AFTER_CONSTRUCTION.has(name) &&
            !info.childNamingProps.has(name) &&
            !info.anchoredProps.has(name) &&
            (info.createProps.has(name) ||
                info.constructOnly.has(name) ||
                (info.construct.has(name) && !belongsToOneWidget(value))),
    );

const instantiate = (typeName: string, type: bigint, input: Props): GObject.Object => {
    const cls = getExactWrapperClass(type, typeName) as WidgetConstructor;

    return constructFitted(cls, input);
};

const createObject = (typeName: string, type: bigint, input: Props): { object: GObject.Object; initialized: Props } => {
    const create = ELEMENTS[typeName]?.behaviors?.find((behavior) => behavior.create !== undefined)?.create;

    return create === undefined
        ? { object: instantiate(typeName, type, input), initialized: input }
        : { object: create(input), initialized: {} };
};

const STYLE_MANAGER_MESSAGE =
    "<AdwStyleManager> constructs a style manager of its own, which libadwaita does not support beside the one it " +
    "keeps for the display. Pass it as the styleManager prop of <AdwApplication> instead, which configures that one";

const refuseProvidedObject = (typeName: string): void => {
    const instead = PROVIDED_OBJECTS[typeName];

    if (instead !== undefined) {
        throw new Error(`<${typeName}> cannot be rendered: ${instead}`);
    }

    if (typeName !== "AdwStyleManager") {
        return;
    }

    if (future.v3StyleManagerElementErrors) {
        throw new Error(`${STYLE_MANAGER_MESSAGE}.`);
    }

    if (process.env.NODE_ENV !== "production") {
        log.warn(
            `${STYLE_MANAGER_MESSAGE}. GTKX 3 will throw here; set future.v3StyleManagerElementErrors to throw now.`,
        );
    }
};

const isMissing = (input: Props, name: string): boolean => input[name] === undefined || input[name] === null;

const findMissingProps = (info: TypeInfo, input: Props): string[] | undefined =>
    info.requiredProps.find((names) => names.every((name) => isMissing(input, name)));

const refuseMissingProps = (typeName: string, info: TypeInfo, input: Props): void => {
    const missing = findMissingProps(info, input);

    if (missing !== undefined) {
        throw new Error(
            `<${typeName}> requires the ${missing.join(" or ")} prop, without which its library cannot create a working ` +
                "object.",
        );
    }
};

const resolveElementNode = (
    typeName: string,
    props: Props,
    dispatch: Dispatch,
    routedObjects: Props,
    isParentOwned: boolean,
): ElementNode | LazyNode => {
    const info = typeInfoFor(typeName);

    if (info.isLazy || isParentOwned) {
        return createLazyNode(typeName, props, dispatch, isParentOwned);
    }

    refuseProvidedObject(typeName);

    const input = constructInput(info, { ...props, ...routedObjects });
    refuseMissingProps(typeName, info, input);

    const type = typeFromName(typeName);
    const { object, initialized } = createObject(typeName, type, input);
    const node = createElementNode(typeName, object, dispatch, contentKindFor(type));
    node.props = initialized;

    return node;
};

export { resolveElementNode };
