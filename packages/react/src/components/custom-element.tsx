import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type {
    Camelized,
    RegisteredPropertyName,
    RegisteredSignalName,
    TypedSignalHandler,
} from "@gtkx/runtime/internal";
import type { ReactElement, ReactNode, Ref } from "react";
import {
    type AnyClass,
    type FutureTypes,
    getClassType,
    type SignalArguments,
    TYPE_INVALID,
    typeFromName,
    typeName,
} from "@gtkx/runtime";
import { isUnregisteredClass, unregisteredLabel } from "@gtkx/runtime/internal";
import type { WiderProp } from "../prop-types.js";
import * as internal from "../internal.js";
import { findComponent } from "../reconciler/metadata.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

/** The handler of a declared signal, which the element also passes the object that emits it. */
type RegisteredSignalHandler<Self, Name extends string> = "v3ExactHandlerTypes" extends keyof FutureTypes
    ? (...args: [...args: SignalArguments<Self, Name>, self: Self]) => unknown
    : TypedSignalHandler<Self, Name>;

/** The elements that a prop takes for a property that holds a `T`: any for an object other than a window or an application. */
type ObjectElement<T> = T extends GObject.Object
    ? T extends Gtk.Application | Gtk.Window
        ? never
        : ReactElement
    : never;

/** Props for the properties, with their notifications, and signals that registering `Self`'s class declared. */
type RegisteredElementProps<Self, K extends keyof Self = RegisteredPropertyName<Self> & keyof Self> = {
    [Name in K]?: WiderProp<Self[Name], ObjectElement<Self[Name]>> | undefined;
} & {
    [Name in K & string as `onNotify${Capitalize<Name>}`]?:
        | ((value: Self[Name], self: Self) => void)
        | null
        | undefined;
} & {
    [Name in RegisteredSignalName<Self> as `on${Capitalize<Camelized<Name>>}`]?:
        | RegisteredSignalHandler<Self, Name>
        | undefined;
};

/**
 * The props of a component that {@link createElementComponent} creates: `P` and, when `P` types `ref` with a class
 * `registerClass` returned, the props for what its registration declared that `P` does not name.
 */
type ElementComponentProps<P> = P extends { ref?: Ref<(infer Self) | null> | undefined }
    ? P & Omit<RegisteredElementProps<Self>, keyof P>
    : P;

/** The component that {@link createElementComponent} creates for the props `P`. */
type ElementComponent<P> = (props: ElementComponentProps<NoInfer<P>>) => ReactNode;

const componentFactories: Record<string, unknown> = internal;

const wrapElement = (typeName: string, Element: NamedComponent<unknown>): NamedComponent<unknown> => {
    const component = findComponent(typeName);

    if (component === undefined) {
        return Element;
    }

    if (typeof component === "function") {
        const AppComponent = component(Element);

        return (props) => <AppComponent {...(props as object)} />;
    }

    const factory = componentFactories[component.export] as (Component: typeof Element) => typeof Element;

    return factory(Element);
};

const assertRegistered = (name: string, cls: unknown): void => {
    if (typeFromName(name) !== TYPE_INVALID) {
        return;
    }

    if (isUnregisteredClass(cls)) {
        throw new TypeError(`<${name}> cannot construct ${unregisteredLabel(cls)}`);
    }

    const type = getClassType(cls as AnyClass | undefined);

    if (type !== TYPE_INVALID) {
        throw new TypeError(
            `<${name}> cannot be rendered: its class is registered as '${typeName(type)}', the name to pass to ` +
                "createElementComponent",
        );
    }
};

/**
 * Creates a JSX component for a GType, including custom types created with `registerClass`.
 * The component behaves as the generated element of the type's nearest ancestor that has one: it runs an application,
 * presents a window or a dialog, pauses a media stream when it unmounts, takes the props that element adds to its
 * properties, such as `items` of a `GMenu`, renders the `component` that `elements.config` names, and routes
 * element-valued props into named child slots, which bare intrinsic elements cannot do.
 *
 * When no type it inherits from places widget children, as for a direct `Gtk.Widget` subclass, each child widget becomes
 * a child of the instance, in JSX order after the children the class creates itself. The class lays them out in
 * `vfuncMeasure` and `vfuncSizeAllocate`, or through its layout manager.
 *
 * Supply the props type as the type argument. It cannot be inferred from the GType name;
 * the default `unknown` accepts no attributes. When the props type types `ref` with an instance of a
 * class that `registerClass` returned, as `GtkWidgetProps<Gauge>` does for a registered `Gauge`, the
 * component also takes the properties that registration declared, typed and documented from the class, an
 * `onNotify…` handler for each of them, and an `on…` handler for each signal it declared. Under
 * `future.v3WiderPropTypes`, a property that holds an object also takes the element that creates it.
 *
 * @param typeName GType name, such as `GtkButton` or a custom `registerClass` type name.
 * @param cls Wrapper class to retain with its registration during tree shaking. Rendering
 * uses `typeName` for lookup and throws when no type is registered under it.
 * @returns A component accepting the specified props.
 */
const createElementComponent: <P = unknown>(typeName: string, cls?: unknown) => ElementComponent<P> = (
    typeName,
    cls,
) => {
    const Element = internal.createElementComponent(typeName);
    let component: NamedComponent<unknown> | undefined;

    const createComponent = (): NamedComponent<unknown> => {
        assertRegistered(typeName, cls);

        return wrapElement(typeName, Element);
    };

    const ElementComponent = (props: unknown): ReactNode => (component ??= createComponent())(props);

    return nameComponent(ElementComponent, typeName);
};

export { createElementComponent, type ElementComponent };
