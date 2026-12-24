import type { Config } from "@gtkx/config";
import { resolveGlitterVersion } from "@gtkx/config/internal";
import { relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { resolveLibraries } from "../gir/libraries.js";
import { resolveBindingFlags } from "../gir/library.js";
import { userElementOptions } from "./generate.js";

type LoadedConfig = { config: Config; configFile: string };

const bindingSettings = (config: Config, root: string): Record<string, unknown> => ({
    libraries: resolveLibraries(config.libraries),
    girPath: config.girPath?.map((path) => resolve(root, path)),
    elements: userElementOptions(config, root),
    ...Object.fromEntries(
        Object.entries(resolveBindingFlags(config.future)).map(([flag, isOn]) => [`future.${flag}`, isOn]),
    ),
    "glitter.version": resolveGlitterVersion(config),
});

/**
 * Checks that a selected configuration file generates the bindings of the project's default one. A project has one set
 * of bindings, which `tsc` and the editor read as the default file describes them.
 *
 * @throws If the files differ in a setting that changes the bindings.
 */
const checkBindingSettings = (root: string, selected: LoadedConfig, defaults: LoadedConfig): void => {
    const expected = bindingSettings(defaults.config, root);
    const setting = Object.entries(bindingSettings(selected.config, root)).find(
        ([name, value]) => !isDeepStrictEqual(value, expected[name]),
    )?.[0];

    if (setting !== undefined) {
        const selectedFile = relative(root, selected.configFile);
        const defaultFile = relative(root, defaults.configFile);

        throw new Error(
            `${selectedFile} cannot be used: its \`${setting}\` differs from that of ${defaultFile}. A project has ` +
                "one set of generated bindings, which tsc and the editor also read, so every configuration file of a " +
                `project must have the same settings for them. Align \`${setting}\` in the two files.`,
        );
    }
};

export { checkBindingSettings };
