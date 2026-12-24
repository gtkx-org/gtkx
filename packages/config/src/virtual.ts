import type { ResolvedConfig } from "./config.ts";
import { BUILTIN_ELEMENTS } from "./builtin-elements.ts";
import { resourceBasePath } from "./resource-base-path.ts";

const GTKX_CONFIG_VIRTUAL_ID = "virtual:gtkx-config";
const RESOLVED_GTKX_CONFIG_VIRTUAL_ID = `\0${GTKX_CONFIG_VIRTUAL_ID}`;
const GTKX_ELEMENTS_VIRTUAL_ID = "virtual:gtkx-elements";
const RESOLVED_GTKX_ELEMENTS_VIRTUAL_ID = `\0${GTKX_ELEMENTS_VIRTUAL_ID}`;

/**
 * The element configs the renderer registers for the app: each lazy type, and each type's construct-only props. A
 * built-in type keeps its own `props`, with the app's construct-only props joined to its own.
 */
const appElements = (config: ResolvedConfig): Record<string, object> => {
    const elements: Record<string, object> = Object.fromEntries(
        config.lazyElements.map((type) => [type, { isLazy: true }]),
    );

    for (const [type, constructOnly] of Object.entries(config.constructOnlyProps)) {
        const builtin = BUILTIN_ELEMENTS[type]?.props;
        const props =
            builtin === undefined
                ? { constructOnly }
                : { ...builtin, constructOnly: [...(builtin.constructOnly ?? []), ...constructOnly] };
        elements[type] = { ...elements[type], props };
    }

    return elements;
};

const renderConfigModule = (
    config: ResolvedConfig,
    localeDir: string | null = null,
    namespaceDomains: Record<string, string> = {},
    applicationId: string = config.applicationId,
): string => {
    return [
        `export const applicationId = ${JSON.stringify(applicationId)};`,
        `export const translationDomain = ${JSON.stringify(config.translationDomain)};`,
        `export const localeDir = ${JSON.stringify(localeDir)};`,
        `export const namespaceDomains = ${JSON.stringify(namespaceDomains)};`,
        `export const resourceBasePath = ${JSON.stringify(resourceBasePath(config.applicationId))};`,
        `export const userEventSignals = ${JSON.stringify(config.userEventSignals)};`,
        `export const future = ${JSON.stringify(config.future)};`,
        `export const elements = ${JSON.stringify(appElements(config))};`,
        `export const controlledProps = ${JSON.stringify(config.controlledProps)};`,
    ].join("\n");
};

const renderComponentRegistration = (config: ResolvedConfig): string[] => {
    const components = Object.entries(config.elementComponents);

    if (components.length === 0) {
        return [];
    }

    return [
        'import { registerAppComponents } from "@gtkx/react/register-elements";',
        ...components.map(
            ([, component], index) =>
                `import { ${component.export} as component${String(index)} } from ${JSON.stringify(component.module)};`,
        ),
        "registerAppComponents({",
        ...components.map(
            ([type, { isInherited }], index) =>
                `${JSON.stringify(type)}: { component: component${String(index)}, isInherited: ${String(isInherited)} },`,
        ),
        "});",
    ];
};

const renderBehaviorRegistration = (config: ResolvedConfig): string[] =>
    config.elements === null
        ? []
        : [
              'import { registerAppElements } from "@gtkx/react/register-elements";',
              `import elements from ${JSON.stringify(config.elements)};`,
              "registerAppElements(elements);",
          ];

const renderElementsModule = (config: ResolvedConfig): string =>
    [...renderComponentRegistration(config), ...renderBehaviorRegistration(config)].join("\n");

export {
    GTKX_CONFIG_VIRTUAL_ID,
    GTKX_ELEMENTS_VIRTUAL_ID,
    RESOLVED_GTKX_CONFIG_VIRTUAL_ID,
    RESOLVED_GTKX_ELEMENTS_VIRTUAL_ID,
    renderConfigModule,
    renderElementsModule,
};
