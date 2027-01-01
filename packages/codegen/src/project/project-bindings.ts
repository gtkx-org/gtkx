import type { Config } from "@gtkx/config";
import {
    isGlitterEnabled,
    resolveControlledProps,
    resolveElementComponents,
    resolveElementProps,
    resolveGirDirs,
    resolveLazyElements,
    resolveOmittedProps,
} from "@gtkx/config/internal";
import type { ProjectBindings } from "../runner.js";
import { resolveLibraries } from "../gir/libraries.js";

const userElementOptions = (
    { elements }: Config,
    root: string,
): Pick<
    ProjectBindings,
    "userComponents" | "userProps" | "userLazyElements" | "userOmittedProps" | "userControlledProps"
> => ({
    userComponents: resolveElementComponents(elements, root),
    userProps: resolveElementProps(elements, root),
    userLazyElements: resolveLazyElements(elements),
    userOmittedProps: resolveOmittedProps(elements),
    userControlledProps: resolveControlledProps(elements),
});

const projectBindings = (config: Config, root: string, configFile: string | undefined): ProjectBindings => ({
    libraries: resolveLibraries(config.libraries),
    girPath: resolveGirDirs(config.girPath, root, isGlitterEnabled(config)),
    configFile,
    ...userElementOptions(config, root),
    future: config.future,
    glitter: config.glitter,
});

export { projectBindings, userElementOptions };
