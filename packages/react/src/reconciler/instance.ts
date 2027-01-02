import type * as GObject from "@gtkx/gi/gobject";
import { FLAGGED_PROVIDED_OBJECTS, PROVIDED_OBJECTS } from "@gtkx/config/elements";
import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, typeFromName, typeIsA } from "@gtkx/runtime";
import { constructFitted, getExactWrapperClass } from "@gtkx/runtime/internal";
import { createLogger, type Logger, pickBy } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";
import type { Props } from "./registry.js";
import { watchRowModel } from "./list-changes.js";
import { type TypeInfo, typeInfoFor } from "./metadata.js";
import { createElementNode, createLazyNode, type Dispatch, type ElementNode, type LazyNode } from "./node.js";
import { ELEMENTS } from "./registry.js";

type WidgetConstructor = new (props: Props) => GObject.Object;

const log: Logger = createLogger("react");
const APPLIED_AFTER_CONSTRUCTION = new Set(["cssClasses", "sensitive", "visible"]);

const STYLE_MANAGER_MESSAGE =
    "<AdwStyleManager> constructs a style manager of its own, which libadwaita does not support beside the one it " +
    "keeps for the display. Pass it as the styleManager prop of <AdwApplication> instead, which configures that one";

const refusedObjects: Record<string, string> = future.v3ProvidedObjectErrors
    ? { ...PROVIDED_OBJECTS, ...FLAGGED_PROVIDED_OBJECTS }
    : PROVIDED_OBJECTS;

const warnedTypes: Set<string> = new Set();

const isClaimedByWidget = (value: unknown): boolean =>
    value instanceof Gtk.Widget || value instanceof Gtk.LayoutManager || value instanceof Gtk.Application;

const constructInput = (info: TypeInfo, props: Props): Props =>
    pickBy(
        props,
        (value, name) =>
            value !== undefined &&
            !APPLIED_AFTER_CONSTRUCTION.has(name) &&
            !(name === "active" && props.group instanceof Gtk.Widget) &&
            !info.childNamingProps.has(name) &&
            !info.anchoredProps.has(name) &&
            !info.committedProps.has(name) &&
            !(value === null && info.selfFilledProps.has(name)) &&
            (info.createProps.has(name) ||
                info.constructOnly.has(name) ||
                (info.construct.has(name) && !isClaimedByWidget(value))),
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

const warnProvidedObject = (typeName: string): void => {
    const instead = FLAGGED_PROVIDED_OBJECTS[typeName];

    if (instead === undefined || warnedTypes.has(typeName)) {
        return;
    }

    warnedTypes.add(typeName);

    log.warn(
        `<${typeName}> constructs an object that has no effect: ${instead} GTKX 3 will throw here; ` +
            "set future.v3ProvidedObjectErrors to throw now.",
    );
};

const refuseProvidedObject = (typeName: string): void => {
    const instead = refusedObjects[typeName];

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

const resolveElementNode = (
    typeName: string,
    props: Props,
    dispatch: Dispatch,
    routedObjects: Props,
): ElementNode | LazyNode => {
    const info = typeInfoFor(typeName);

    if (info.isLazy) {
        return createLazyNode(typeName, props, dispatch, false);
    }

    refuseProvidedObject(typeName);
    const input = constructInput(info, { ...props, ...routedObjects });
    const type = typeFromName(typeName);

    if (input.model !== undefined && typeIsA(type, getClassType(Gtk.Widget))) {
        watchRowModel(input.model);
    }

    const { object, initialized } = createObject(typeName, type, input);

    if (process.env.NODE_ENV !== "production") {
        warnProvidedObject(typeName);
    }

    const node = createElementNode(typeName, object, dispatch, info.contentKind);
    node.props = initialized;

    return node;
};

export { resolveElementNode };
