import type { Config } from "@gtkx/config";
import { resolveFuture } from "@gtkx/config/internal";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { resolveLibraries } from "../gir/libraries.js";
import { resolveBindingFlags } from "../gir/library.js";
import { userElementOptions } from "./generate.js";

const bindingSettings = (config: Config, root: string): Record<string, unknown> => ({
    libraries: resolveLibraries(config.libraries),
    girPath: config.girPath?.map((path) => resolve(root, path)),
    elements: userElementOptions(config, root),
    ...Object.fromEntries(
        Object.entries(resolveBindingFlags(resolveFuture(config))).map(([flag, isOn]) => [
            flag === "v3UseGlitter" ? "glitter" : `future.${flag}`,
            isOn,
        ]),
    ),
});

/**
 * Finds a setting that makes a configuration generate other bindings than the one it has to match.
 *
 * @returns The name of the first setting that differs, or undefined when both describe the same bindings.
 */
const findBindingDifference = (root: string, config: Config, expected: Config): string | undefined => {
    const settings = bindingSettings(expected, root);

    return Object.entries(bindingSettings(config, root)).find(
        ([name, value]) => !isDeepStrictEqual(value, settings[name]),
    )?.[0];
};

export { findBindingDifference };
