import type { Config } from "@gtkx/config";
import {
    resolveControlledProps,
    resolveElementComponents,
    resolveElementProps,
    resolveLazyElements,
    resolveOmittedProps,
} from "@gtkx/config/internal";
import { type CodegenRunnerResult, runCodegen } from "../runner.js";
import { type CodegenInputs, isCodegenStale, resolveCodegenInputs } from "./freshness.js";

type GenerateBindingsOptions = {
    cwd: string;
    config: Config;
    isForced?: boolean;
    lockTimeoutMs?: number | undefined;
    /** Runs before the bindings are written, and receives whether they are missing rather than out of date. */
    onRegenerate?: ((isMissing: boolean) => void) | undefined;
};

type GenerateBindingsResult = CodegenRunnerResult & CodegenInputs & { isForced: boolean };

const GIR_PATH_MISSING_MESSAGE =
    "No GIR search paths available. Install gobject-introspection " +
    "(Linux: `sudo dnf install gobject-introspection-devel` or `sudo apt install libgirepository1.0-dev`), " +
    "or set `girPath` in gtkx.config.ts.";

const generateBindings = async (options: GenerateBindingsOptions): Promise<GenerateBindingsResult> => {
    const { config } = options;
    const inputs = await resolveCodegenInputs(options.cwd, config);
    const { girPath, libraries, store } = inputs;

    if (girPath.length === 0) {
        throw new Error(GIR_PATH_MISSING_MESSAGE);
    }

    const isMissing = isCodegenStale(inputs);
    const isForced = options.isForced === true || isMissing;
    const result = await runCodegen({
        libraries,
        girPath,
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
        userComponents: resolveElementComponents(config.elements, options.cwd),
        userProps: resolveElementProps(config.elements, options.cwd),
        userLazyElements: resolveLazyElements(config.elements),
        userOmittedProps: resolveOmittedProps(config.elements),
        userControlledProps: resolveControlledProps(config.elements),
        future: config.future,
        isForced,
        isSharingForced: options.isForced === true,
        lockTimeoutMs: options.lockTimeoutMs,
        onRegenerate: () => options.onRegenerate?.(isMissing),
    });

    return { ...result, ...inputs, isForced };
};

export { generateBindings };
