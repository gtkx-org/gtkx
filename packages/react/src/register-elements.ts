import { registerAppElements as registerAppElementsImpl } from "./internal.js";
import type { ElementConfig } from "./reconciler/registry.js";

/**
 * Registers the element behavior map of the module that `elements.behaviors` names, ahead of the built-in
 * behaviors.
 *
 * @deprecated Since 2.6. Only the module GTKX generates for `elements.behaviors` calls it, and it has no replacement.
 * It will be removed in 3.0 with the `@gtkx/react/register-elements` entry point.
 */
const registerAppElements: (elements: Record<string, ElementConfig<never>>) => void = registerAppElementsImpl;

export { registerAppElements };
