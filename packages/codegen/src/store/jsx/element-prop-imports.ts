import { DOCUMENTED_PROPS, type ElementPropsExport, type ModuleExport, SELF_TYPED_PROPS } from "@gtkx/config/elements";

type ElementPropTypeRef = ElementPropsExport & { type: string };
type ElementProps = Record<string, ElementPropsExport>;

const elementProps: Map<string, ElementPropsExport> = new Map();

const setElementProps = (props: ElementProps): void => {
    elementProps.clear();

    for (const [glibName, ref] of Object.entries(props)) {
        elementProps.set(glibName, ref);
    }
};

const elementPropTypeFor = (glibName: string): ElementPropTypeRef | undefined => {
    const ref = elementProps.get(glibName);

    return ref === undefined ? undefined : { type: glibName, ...ref };
};

const factoryElementPropTypeFor = (glibName: string): ElementPropTypeRef | undefined => {
    const props = elementPropTypeFor(glibName);

    return props?.composition === "factory" ? props : undefined;
};

const inheritablePropsNameFor = (glibName: string): string =>
    factoryElementPropTypeFor(glibName) === undefined ? `${glibName}Props` : `${glibName}BaseProps`;

const elementBasePropTypeFor = (glibName: string): ElementPropTypeRef | undefined => {
    const props = elementPropTypeFor(glibName);

    return props?.composition === "factory" ? undefined : props;
};

const isSameExport = (left: ModuleExport, right: ModuleExport): boolean =>
    left.module === right.module && left.export === right.export;

/** Whether the props type takes the element's own type as its type argument. */
const isSelfTypedProps = (props: ElementPropsExport): boolean =>
    SELF_TYPED_PROPS.some((typed) => isSameExport(typed, props));

/** Whether the props type of the element named `glibName` documents `jsName` in place of the library. */
const isDocumentedProp = (glibName: string | undefined, jsName: string): boolean => {
    const declared = glibName === undefined ? undefined : elementPropTypeFor(glibName);

    return (
        declared !== undefined &&
        DOCUMENTED_PROPS.some((documented) => isSameExport(documented, declared) && documented.props.includes(jsName))
    );
};

const isInheritedFactoryProps = (glibName: string, ancestor: string, props: ElementPropsExport | undefined): boolean =>
    ancestor !== glibName && props?.composition === "factory";

const collectConfiguredConstructOnlyProps = (
    glibNames: Iterable<string>,
    shouldSkip: (ancestor: string, props: ElementPropsExport | undefined) => boolean,
): string[] => {
    const names: Set<string> = new Set();

    for (const ancestor of glibNames) {
        const props = elementProps.get(ancestor);

        if (shouldSkip(ancestor, props)) {
            continue;
        }

        const constructOnly = props?.constructOnly ?? [];

        for (const name of constructOnly) {
            names.add(name);
        }
    }

    return [...names];
};

const configuredConstructOnlyPropsFor = (glibName: string, glibNames: Iterable<string>): string[] =>
    collectConfiguredConstructOnlyProps(glibNames, (ancestor, props) =>
        isInheritedFactoryProps(glibName, ancestor, props),
    );

const inheritableConfiguredConstructOnlyPropsFor = (glibNames: Iterable<string>): string[] =>
    collectConfiguredConstructOnlyProps(glibNames, (_ancestor, props) => props?.composition === "factory");

export {
    setElementProps,
    elementPropTypeFor,
    factoryElementPropTypeFor,
    inheritablePropsNameFor,
    elementBasePropTypeFor,
    isSelfTypedProps,
    isDocumentedProp,
    configuredConstructOnlyPropsFor,
    inheritableConfiguredConstructOnlyPropsFor,
    type ElementProps,
};
