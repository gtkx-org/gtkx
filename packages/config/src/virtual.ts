import type { ResolvedConfig } from "./config.ts";
import { resourceBasePath } from "./resource-base-path.ts";

const GTKX_CONFIG_VIRTUAL_ID = "virtual:gtkx-config";
const RESOLVED_GTKX_CONFIG_VIRTUAL_ID = `\0${GTKX_CONFIG_VIRTUAL_ID}`;

const renderConfigModule = (config: ResolvedConfig, localeDir: string | null = null): string => {
    const lazyJson = JSON.stringify(Object.fromEntries(config.lazyElements.map((type) => [type, { isLazy: true }])));

    const behaviorImports =
        config.elements === null
            ? []
            : [
                  'import { mergeElementConfigs } from "@gtkx/react/config";',
                  `import __elementBehaviors from ${JSON.stringify(config.elements)};`,
              ];

    return [
        ...behaviorImports,
        `export const applicationId = ${JSON.stringify(config.applicationId)};`,
        `export const translationDomain = ${JSON.stringify(config.translationDomain)};`,
        `export const localeDir = ${JSON.stringify(localeDir)};`,
        `export const resourceBasePath = ${JSON.stringify(resourceBasePath(config.applicationId))};`,
        `export const userEventSignals = ${JSON.stringify(config.userEventSignals)};`,
        `export const future = ${JSON.stringify(config.future)};`,
        config.elements === null
            ? `export const elements = ${lazyJson};`
            : `export const elements = mergeElementConfigs(__elementBehaviors, ${lazyJson});`,
    ].join("\n");
};

export { GTKX_CONFIG_VIRTUAL_ID, RESOLVED_GTKX_CONFIG_VIRTUAL_ID, renderConfigModule };
