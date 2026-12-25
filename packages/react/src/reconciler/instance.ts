import { PROVIDED_OBJECTS, PROVIDED_SOURCE_OBJECTS } from "@gtkx/config/elements";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { typeFromName } from "@gtkx/runtime";
import { constructFitted, getExactWrapperClass } from "@gtkx/runtime/internal";
import { createLogger, type Logger, pickBy } from "@gtkx/utils";
import { future } from "virtual:gtkx-config";
import type { Props } from "./registry.js";
import { type TypeInfo, typeInfoFor } from "./metadata.js";
import { createElementNode, createLazyNode, type Dispatch, type ElementNode, type LazyNode } from "./node.js";
import { ELEMENTS } from "./registry.js";

type WidgetConstructor = new (props: Props) => GObject.Object;

const log: Logger = createLogger("react");

const APPLIED_AFTER_CONSTRUCTION = new Set(["cssClasses", "visible"]);

/**
 * Whether a widget given `value` claims it: a widget has one parent, a layout manager lays out one widget, and an
 * application runs for as long as it has a window.
 */
const isClaimedByWidget = (value: unknown): boolean =>
    value instanceof Gtk.Widget || value instanceof Gtk.LayoutManager || value instanceof Gtk.Application;

/**
 * The props an object of `info`'s type is constructed with. A widget, layout manager or application waits for the
 * element's commit unless only construction takes it, so a render React abandons leaves it free for the render React
 * tries next. So does the `active` of a button with a `group`: GTK deselects the others of a group when a button becomes
 * active, not when an active one joins.
 */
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

const STYLE_MANAGER_MESSAGE =
    "<AdwStyleManager> constructs a style manager of its own, which libadwaita does not support beside the one it " +
    "keeps for the display. Pass it as the styleManager prop of <AdwApplication> instead, which configures that one";

const refusedObjects: Record<string, string> = future.v3ProvidedObjectErrors
    ? { ...PROVIDED_OBJECTS, ...PROVIDED_SOURCE_OBJECTS }
    : PROVIDED_OBJECTS;
const warnedTypes: Set<string> = new Set();

const warnProvidedSourceObject = (typeName: string): void => {
    const instead = PROVIDED_SOURCE_OBJECTS[typeName];

    if (instead === undefined || warnedTypes.has(typeName)) {
        return;
    }

    warnedTypes.add(typeName);
    log.warn(
        `<${typeName}> constructs an object that has no effect in a source view: ${instead} GTKX 3 will throw here; ` +
            "set future.v3ProvidedObjectErrors to throw now.",
    );
};

const refuseProvidedObject = (typeName: string): void => {
    const instead = refusedObjects[typeName];

    if (instead !== undefined) {
        throw new Error(`<${typeName}> cannot be rendered: ${instead}`);
    }

    if (process.env.NODE_ENV !== "production") {
        warnProvidedSourceObject(typeName);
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
    isParentOwned: boolean,
): ElementNode | LazyNode => {
    const info = typeInfoFor(typeName);

    if (info.isLazy || isParentOwned) {
        return createLazyNode(typeName, props, dispatch, isParentOwned);
    }

    refuseProvidedObject(typeName);

    const input = constructInput(info, { ...props, ...routedObjects });
    const type = typeFromName(typeName);
    const { object, initialized } = createObject(typeName, type, input);
    const node = createElementNode(typeName, object, dispatch, info.contentKind);
    node.props = initialized;

    return node;
};

export { resolveElementNode };
