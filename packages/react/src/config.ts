/**
 * Element registration and renderer behaviors, such as `defineElements` and `defineBehavior`.
 *
 * @packageDocumentation
 */
import { BUILTIN_ELEMENTS as BUILTIN_ELEMENT_METADATA } from "@gtkx/config/elements";
import { createLogger, type Logger } from "@gtkx/utils";
import { type ElementConfig, ELEMENTS as REGISTERED_ELEMENTS } from "./reconciler/registry.js";

/**
 * The element configs GTKX ships for GTK and libadwaita types, keyed by GLib type name.
 *
 * @deprecated Since 2.6. The renderer registers these configs itself, and it has no replacement. It will be removed
 * in 3.0.
 */
const BUILTIN_ELEMENTS: Record<string, ElementConfig> = BUILTIN_ELEMENT_METADATA;

const log: Logger = createLogger("react");
const deprecation = { hasWarned: false };

/**
 * Every registered element config, keyed by GLib type name.
 *
 * @deprecated Since 2.2. Export element behaviors from the module that `elements.behaviors` names in
 * `gtkx.config.ts`; a component library exports its behaviors for the app to include there. It will be removed in
 * 3.0.
 */
const ELEMENTS: Record<string, ElementConfig> = new Proxy(REGISTERED_ELEMENTS, {
    set: (target, type, config) => {
        if (process.env.NODE_ENV !== "production" && !deprecation.hasWarned) {
            deprecation.hasWarned = true;
            log.warn(
                "ELEMENTS from @gtkx/react/config is deprecated and will be removed in GTKX 3. " +
                    "Export element behaviors from the module that elements.behaviors names in gtkx.config.ts.",
            );
        }

        return Reflect.set(target, type, config);
    },
});

export { BUILTIN_ELEMENTS, ELEMENTS };
export type {
    DetachInfo,
    ElementBehavior,
    ElementConfig,
    ElementPropsExport,
    HookProps,
    ModuleExport,
    PlaceInfo,
    Props,
} from "./reconciler/registry.js";
export { defineBehavior, defineElements, mergeElementConfigs } from "./reconciler/registry.js";
