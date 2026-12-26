import type { Config } from "@gtkx/config";
import {
    resolveControlledProps,
    resolveElementComponents,
    resolveElementProps,
    resolveLazyElements,
    resolveOmittedProps,
} from "@gtkx/config/internal";
import { resolveGirDirs } from "../gir/gir-path.js";
import { type CodegenRunnerOptions, type CodegenRunnerResult, runCodegen } from "../runner.js";
import { type CodegenInputs, resolveCodegenInputs } from "./store.js";

type GenerateBindingsOptions = {
    cwd: string;
    config: Config;
    configFile?: string | undefined;
    isForced?: boolean;
    lockTimeoutMs?: number | undefined;
    onRegenerate?: CodegenRunnerOptions["onRegenerate"];
};

type GenerateBindingsResult = CodegenRunnerResult & CodegenInputs;

const GIR_PATH_MISSING_MESSAGE =
    "No GIR search paths available. Install gobject-introspection " +
    "(Linux: `sudo dnf install gobject-introspection-devel` or `sudo apt install libgirepository1.0-dev`), " +
    "or set `girPath` in gtkx.config.ts.";

const userElementOptions = (
    { elements }: Config,
    root: string,
): Pick<
    CodegenRunnerOptions,
    "userComponents" | "userProps" | "userLazyElements" | "userOmittedProps" | "userControlledProps"
> => ({
    userComponents: resolveElementComponents(elements, root),
    userProps: resolveElementProps(elements, root),
    userLazyElements: resolveLazyElements(elements),
    userOmittedProps: resolveOmittedProps(elements),
    userControlledProps: resolveControlledProps(elements),
});

const generateBindings = async (options: GenerateBindingsOptions): Promise<GenerateBindingsResult> => {
    const { config } = options;
    const inputs = await resolveCodegenInputs(options.cwd, config);
    const { girPath, libraries, store } = inputs;

    if (girPath.length === 0) {
        throw new Error(GIR_PATH_MISSING_MESSAGE);
    }

    const result = await runCodegen({
        libraries,
        girPath: resolveGirDirs(config.girPath, options.cwd, config.future),
        gi: {
            storeDir: store.giStoreDir,
            linkDir: store.giLinkDir,
            version: store.runtimeVersion,
            owner: store.owner,
            dependencies: store.giDependencies,
        },
        jsx:
            store.react === null
                ? undefined
                : {
                      storeDir: store.jsxStoreDir,
                      linkDir: store.jsxLinkDir,
                      version: store.react.version,
                      owner: store.owner,
                      dependencies: store.jsxDependencies,
                  },
        configFile: options.configFile,
        ...userElementOptions(config, options.cwd),
        future: config.future,
        glitter: config.glitter,
        isForced: options.isForced === true,
        isSharingForced: options.isForced === true,
        lockTimeoutMs: options.lockTimeoutMs,
        onRegenerate: options.onRegenerate,
    });

    return { ...result, ...inputs };
};

export { generateBindings, userElementOptions };
