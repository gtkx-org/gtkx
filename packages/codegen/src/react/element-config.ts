import type { Config, ElementConfigOptions, FutureOptions } from "@gtkx/config";
import {
    BUILTIN_ELEMENTS,
    CONTROLLED_PROPS,
    type ControlledProp,
    type ElementPropsExport,
    mergeControlledProps,
    type ModuleExport,
    UNSUPPORTED_PROPS,
} from "@gtkx/config/elements";
import {
    resolveAcceptedChildTypes,
    resolveControlledProps,
    resolveElementProps,
    resolveFuture,
    resolveLazyElements,
    resolveOmittedProps,
} from "@gtkx/config/internal";
import { isAbsolute, relative } from "node:path";
import { PROPS_ORIGIN, resolvePropsModule } from "../docs/props-modules.js";
import { mergeOmittedProps, type OmittedProps } from "../store/jsx/omitted-props.js";

/** The framework's built-in element config, split into the maps codegen consumes. */
type BuiltinElements = {
    /** Component wrappers keyed by GLib type name; an element without one inherits its nearest ancestor's. */
    components: Record<string, ModuleExport>;
    /** GLib type names with no GObject of their own, exported as elements that drop their construct-only props. */
    lazyElements: string[];
    /** Base props interfaces the generated element props extend, keyed by GLib type name. */
    props: Record<string, ElementPropsExport>;
    /** Props left out of the generated element props, keyed by GLib type name, unsupported properties included. */
    omittedProps: OmittedProps;
    /** Props that hold state the user edits, keyed by GLib type name, each of which also takes its `default*` prop. */
    controlledProps: Record<string, Record<string, ControlledProp>>;
};

type DocsBuiltinElements = BuiltinElements & { acceptedChildTypes: Record<string, string[]> };
type ElementOptions = Omit<DocsBuiltinElements, "components"> & { future: FutureOptions };

const applyBuiltinElement = (target: BuiltinElements, type: string, config: ElementConfigOptions): void => {
    if (config.component !== undefined) {
        target.components[type] = config.component;
    }

    if (config.props !== undefined) {
        target.props[type] = config.props;
    }

    if (config.omittedProps !== undefined) {
        target.omittedProps[type] = [...(target.omittedProps[type] ?? []), ...config.omittedProps];
    }

    if (config.isLazy === true) {
        target.lazyElements.push(type);
    }
};

const collectBuiltinElements = (target: BuiltinElements, elements: Record<string, ElementConfigOptions>): void => {
    for (const [type, config] of Object.entries(elements)) {
        applyBuiltinElement(target, type, config);
    }

    for (const [type, names] of Object.entries(UNSUPPORTED_PROPS)) {
        applyBuiltinElement(target, type, { omittedProps: names });
    }
};

/**
 * Reads the framework's built-in element metadata without importing the renderer or generated bindings.
 */
const readBuiltinElements = (): Promise<BuiltinElements> => {
    const result: BuiltinElements = {
        components: {},
        lazyElements: [],
        props: {},
        omittedProps: {},
        controlledProps: CONTROLLED_PROPS,
    };

    collectBuiltinElements(result, BUILTIN_ELEMENTS);

    return Promise.resolve(result);
};

const readBuiltinElementsForDocs = (): Promise<DocsBuiltinElements> => {
    const elements = BUILTIN_ELEMENTS;

    const result: DocsBuiltinElements = {
        components: {},
        lazyElements: [],
        props: {},
        omittedProps: {},
        controlledProps: CONTROLLED_PROPS,
        acceptedChildTypes: {},
    };

    collectBuiltinElements(result, elements);

    result.props = Object.fromEntries(
        Object.entries(result.props).map(([type, ref]) => [
            type,
            { ...ref, module: resolvePropsModule(ref.module, PROPS_ORIGIN) },
        ]),
    );

    for (const [type, config] of Object.entries(elements)) {
        if (config.acceptedChildTypes !== undefined) {
            result.acceptedChildTypes[type] = [...config.acceptedChildTypes];
        }
    }

    return Promise.resolve(result);
};

const relativeModules = <T extends ModuleExport>(references: Record<string, T>, from: string): Record<string, T> =>
    Object.fromEntries(
        Object.entries(references).map(([type, reference]) => {
            if (!isAbsolute(reference.module)) {
                return [type, reference];
            }

            const path = relative(from, reference.module);

            return [type, { ...reference, module: path.startsWith("..") ? path : `./${path}` }];
        }),
    );

const resolveElementOptions = async (
    config: Pick<Config, "elements" | "future" | "glitter">,
    root: string,
): Promise<ElementOptions> => {
    const builtin = await readBuiltinElementsForDocs();

    return {
        props: { ...builtin.props, ...resolveElementProps(config.elements, root) },
        acceptedChildTypes: { ...builtin.acceptedChildTypes, ...resolveAcceptedChildTypes(config.elements) },
        omittedProps: mergeOmittedProps(builtin.omittedProps, resolveOmittedProps(config.elements)),
        lazyElements: [...builtin.lazyElements, ...resolveLazyElements(config.elements)],
        controlledProps: mergeControlledProps(builtin.controlledProps, resolveControlledProps(config.elements)),
        future: resolveFuture(config),
    };
};

export type { ModuleExport } from "@gtkx/config/elements";
export { readBuiltinElements, relativeModules, resolveElementOptions, type BuiltinElements };
