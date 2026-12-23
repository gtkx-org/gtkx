import { APP_COMPONENTS, type AppComponent, type ElementConfig, registerElements } from "./reconciler/registry.js";

/**
 * Registers the element behavior map of the module that `elements.behaviors` names, ahead of the built-in
 * behaviors. `virtual:gtkx-elements` calls it before any of the app's own modules run.
 */
const registerAppElements = (elements: Record<string, ElementConfig<never>>): void => {
    registerElements(elements, { isPrepended: true });
};

/**
 * Registers the components that `elements.config` names, keyed by GLib type name. An element looks its component up
 * when it first renders, so `virtual:gtkx-elements` may call this after modules that create elements.
 */
const registerAppComponents = (components: Record<string, AppComponent>): void => {
    Object.assign(APP_COMPONENTS, components);
};

export { registerAppComponents, registerAppElements };
