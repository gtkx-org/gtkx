import { type ElementConfig, registerElements } from "./reconciler/registry.js";

/**
 * Registers the element behavior map of the module that `elements.behaviors` names, ahead of the built-in
 * behaviors. `virtual:gtkx-elements` calls it before any of the app's own modules run.
 */
const registerAppElements = (elements: Record<string, ElementConfig<never>>): void => {
    registerElements(elements, { isPrepended: true });
};

export { registerAppElements };
