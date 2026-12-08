import type { ResolvedConfig } from "./config.ts";
import { resourceBasePath } from "./resource-base-path.ts";

const GTKX_CONFIG_VIRTUAL_ID = "virtual:gtkx-config";
const RESOLVED_GTKX_CONFIG_VIRTUAL_ID = `\0${GTKX_CONFIG_VIRTUAL_ID}`;
const GTKX_ELEMENTS_VIRTUAL_ID = "virtual:gtkx-elements";
const RESOLVED_GTKX_ELEMENTS_VIRTUAL_ID = `\0${GTKX_ELEMENTS_VIRTUAL_ID}`;

const renderConfigModule = (
    config: ResolvedConfig,
    localeDir: string | null = null,
    namespaceDomains: Record<string, string> = {},
): string => {
    const lazyJson = JSON.stringify(Object.fromEntries(config.lazyElements.map((type) => [type, { isLazy: true }])));

    return [
        `export const applicationId = ${JSON.stringify(config.applicationId)};`,
        `export const translationDomain = ${JSON.stringify(config.translationDomain)};`,
        `export const localeDir = ${JSON.stringify(localeDir)};`,
        `export const namespaceDomains = ${JSON.stringify(namespaceDomains)};`,
        `export const resourceBasePath = ${JSON.stringify(resourceBasePath(config.applicationId))};`,
        `export const userEventSignals = ${JSON.stringify(config.userEventSignals)};`,
        `export const future = ${JSON.stringify(config.future)};`,
        `export const elements = ${lazyJson};`,
    ].join("\n");
};

const renderElementsModule = (config: ResolvedConfig): string =>
    config.elements === null
        ? ""
        : [
              'import { registerAppElements } from "@gtkx/react/register-elements";',
              `import elements from ${JSON.stringify(config.elements)};`,
              "registerAppElements(elements);",
          ].join("\n");

export {
    GTKX_CONFIG_VIRTUAL_ID,
    GTKX_ELEMENTS_VIRTUAL_ID,
    RESOLVED_GTKX_CONFIG_VIRTUAL_ID,
    RESOLVED_GTKX_ELEMENTS_VIRTUAL_ID,
    renderConfigModule,
    renderElementsModule,
};
