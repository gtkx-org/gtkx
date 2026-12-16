import type { CSSInterpolation, RegisteredCache, SerializedStyles } from "@emotion/serialize";
import { serializeStyles } from "@emotion/serialize";
import { serializeRule, terminateDeclarations } from "./serialize-rule.js";
import { StyleSheet } from "./stylesheet.js";

/** A `cx` argument: a non-empty class name, or a boolean or nullish value that is dropped. */
type CxToken = string | boolean | undefined | null;

/**
 * The `css`, `cx` and `injectGlobal` helpers bound to one GTK4 stylesheet. Its generated classes join a registry that
 * other stylesheets may share, so `cx` and interpolation see the classes of all of them.
 */
type Css = {
    /**
     * Serializes the given style interpolations, inserts the resulting rules into the stylesheet, and
     * returns the generated GTK4 CSS class name.
     */
    css: (...args: CSSInterpolation[]) => string;
    /**
     * Filters out falsy tokens and returns the remaining class names, collapsing two or more classes generated for
     * one stylesheet into one merged class of that stylesheet where later declarations win. Nested rules and at-rules
     * follow all merged declarations, as within one `css` call. Classes of different stylesheets stay apart.
     */
    cx: (...classNames: CxToken[]) => string[];
    /** Serializes and inserts the given styles into the stylesheet globally, unscoped by any class. */
    injectGlobal: (...args: CSSInterpolation[]) => void;
    /**
     * Removes the global styles injected for `owner` and returns an `injectGlobal` whose styles belong to
     * `owner`. They keep the stylesheet position of the owner's first styles.
     */
    injectGlobalFor: (owner: string) => (...args: CSSInterpolation[]) => void;
};

type CssRegistry = {
    registered: RegisteredCache;
    owners: Map<string, CssState>;
};
type CssState = {
    key: string;
    sheet: StyleSheet;
    global: Set<string>;
    scoped: Set<string>;
    registry: CssRegistry;
};

const getClassName = (state: CssState, serialized: SerializedStyles): string => `${state.key}-${serialized.name}`;
const isNonEmptyString = (token: CxToken): token is string => typeof token === "string" && token.length > 0;

const didMarkNewStyle = (inserted: Set<string>, serialized: SerializedStyles): boolean => {
    if (inserted.has(serialized.name)) {
        return false;
    }

    inserted.add(serialized.name);

    return true;
};

const insertStyles = (state: CssState, serialized: SerializedStyles): void => {
    if (!didMarkNewStyle(state.scoped, serialized)) {
        return;
    }

    const className = getClassName(state, serialized);
    const styles = terminateDeclarations(serialized.styles);

    state.sheet.insert(serializeRule(`.${className}{${styles}}`));

    state.registry.registered[className] = styles;
    state.registry.owners.set(className, state);
};

const insertWithoutScoping = (
    state: CssState,
    inserted: Set<string>,
    args: CSSInterpolation[],
    owner?: string,
): void => {
    const serialized = serializeStyles(args, state.registry.registered);

    if (!didMarkNewStyle(inserted, serialized)) {
        return;
    }

    state.sheet.insert(serializeRule(serialized.styles), owner);
};

const injectGlobalFor = (state: CssState, owner: string): Css["injectGlobal"] => {
    const inserted: Set<string> = new Set();
    state.sheet.clear(owner);

    return (...args) => {
        insertWithoutScoping(state, inserted, args, owner);
    };
};

const cssClassName = (state: CssState, args: CSSInterpolation[]): string => {
    const serialized = serializeStyles(args, state.registry.registered);
    insertStyles(state, serialized);

    return getClassName(state, serialized);
};

const mergeClasses = (registry: CssRegistry, owner: CssState | undefined, classNames: string[]): string[] => {
    if (owner === undefined || classNames.length < 2) {
        return classNames;
    }

    return [cssClassName(owner, [classNames.map((className) => registry.registered[className]).join("")])];
};

const cxClassNames = (registry: CssRegistry, classNames: CxToken[]): string[] =>
    [...Map.groupBy(classNames.filter(isNonEmptyString), (className) => registry.owners.get(className))].flatMap(
        ([owner, group]) => mergeClasses(registry, owner, group),
    );

const createCssRegistry = (): CssRegistry => ({
    registered: Object.create(null) as RegisteredCache,
    owners: new Map(),
});

const createCss = (registry: CssRegistry, key: string, priority: number): Css => {
    const state: CssState = {
        key,
        sheet: new StyleSheet(priority),
        global: new Set(),
        scoped: new Set(),
        registry,
    };

    return {
        css: (...args) => cssClassName(state, args),
        cx: (...classNames) => cxClassNames(registry, classNames),
        injectGlobal: (...args) => {
            insertWithoutScoping(state, state.global, args);
        },
        injectGlobalFor: (owner) => injectGlobalFor(state, owner),
    };
};

export { createCss, createCssRegistry, type Css };
