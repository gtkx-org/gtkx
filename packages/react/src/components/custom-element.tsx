import type {
    Camelized,
    RegisteredPropertyName,
    RegisteredSignalName,
    TypedSignalHandler,
} from "@gtkx/runtime/internal";
import type { ElementType, ReactNode, Ref } from "react";
import { once } from "@gtkx/utils";
import type { ComponentFactory } from "../reconciler/registry.js";
import * as internal from "../internal.js";
import { findComponent } from "../reconciler/metadata.js";

/** Props for the properties, with their notifications, and signals that registering `Self`'s class declared. */
type RegisteredElementProps<Self, K extends keyof Self = RegisteredPropertyName<Self> & keyof Self> = {
    [Name in K]?: Self[Name] | undefined;
} & {
    [Name in K & string as `onNotify${Capitalize<Name>}`]?:
        | ((value: Self[Name], self: Self) => void)
        | null
        | undefined;
} & {
    [Name in RegisteredSignalName<Self> as `on${Capitalize<Camelized<Name>>}`]?:
        | TypedSignalHandler<Self, Name>
        | undefined;
};

/**
 * The props of a component that {@link createElementComponent} creates: `P` and, when `P` types `ref` with a class
 * `registerClass` returned, the props for what its registration declared that `P` does not name.
 */
type ElementComponentProps<P> = P extends { ref?: Ref<(infer Self) | null> | undefined }
    ? P & Omit<RegisteredElementProps<Self>, keyof P>
    : P;

const componentFactories: Record<string, unknown> = internal;

const wrapElement = (typeName: string, Element: ElementType): ElementType => {
    const component = findComponent(typeName);

    if (component === undefined) {
        return Element;
    }

    const factory = typeof component === "function" ? component : componentFactories[component.export];

    return (factory as ComponentFactory)(Element);
};

/**
 * Creates a JSX component for a GType, including custom types created with `registerClass`.
 * The component behaves as the generated element of the type's nearest ancestor that has one: it runs an application,
 * presents a window or a dialog, takes the props that element adds to its properties, such as `items` of a `GMenu`,
 * renders the `component` that `elements.config` names, and routes element-valued props into named child slots, which
 * bare intrinsic elements cannot do.
 *
 * Supply the props type as the type argument. It cannot be inferred from the GType name;
 * the default `unknown` accepts no attributes. When the props type types `ref` with an instance of a
 * class that `registerClass` returned, as `GtkWidgetProps<Gauge>` does for a registered `Gauge`, the
 * component also takes the properties that registration declared, typed and documented from the class, an
 * `onNotify…` handler for each of them, and an `on…` handler for each signal it declared.
 *
 * @param typeName GType name, such as `GtkButton` or a custom `registerClass` type name.
 * @param cls Wrapper class to retain with its registration during tree shaking. Rendering
 * uses `typeName` for lookup.
 * @returns A component accepting the specified props.
 */
const createElementComponent: <P = unknown>(
    typeName: string,
    cls?: unknown,
) => (props: ElementComponentProps<P>) => ReactNode = (typeName) => {
    const Element = internal.createElementComponent(typeName);
    const getComponent = once(() => wrapElement(typeName, Element));

    const ElementComponent = (props: unknown): ReactNode => {
        const Component = getComponent();

        return Component === Element ? Element(props) : <Component {...(props as object)} />;
    };

    if (process.env.NODE_ENV !== "production") {
        ElementComponent.displayName = typeName;
    }

    return ElementComponent;
};

export { createElementComponent };
