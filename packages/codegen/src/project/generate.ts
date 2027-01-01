import type { Config } from "@gtkx/config";
import { type CodegenRunnerOptions, type CodegenRunnerResult, runWorkspaceCodegen } from "../runner.js";
import { projectBindings } from "./project-bindings.js";
import { type CodegenInputs, resolveCodegenInputs } from "./store.js";
import { readWorkspaceProjects } from "./workspace.js";

type GenerateBindingsOptions = {
    cwd: string;
    config: Config;
    configFile?: string | undefined;
    workspacePackages?: string[];
    isForced?: boolean;
    lockTimeoutMs?: number | undefined;
    onRegenerate?: CodegenRunnerOptions["onRegenerate"];
};

type GenerateBindingsResult = CodegenRunnerResult & CodegenInputs;

const GIR_PATH_MISSING_MESSAGE =
    "No GIR search paths available. Install gobject-introspection " +
    "(Linux: `sudo dnf install gobject-introspection-devel` or `sudo apt install libgirepository1.0-dev`), " +
    "or set `girPath` in gtkx.config.ts.";

const generateBindings = async (options: GenerateBindingsOptions): Promise<GenerateBindingsResult> => {
    const { config } = options;
    const inputs = await resolveCodegenInputs(options.cwd, config);
    const { girPath, store } = inputs;

    if (girPath.length === 0) {
        throw new Error(GIR_PATH_MISSING_MESSAGE);
    }

    const result = await runWorkspaceCodegen({
        ...projectBindings(config, options.cwd, options.configFile),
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
        workspaceProjects: await readWorkspaceProjects(store, options.workspacePackages ?? []),
        isForced: options.isForced === true,
        isSharingForced: options.isForced === true,
        lockTimeoutMs: options.lockTimeoutMs,
        onRegenerate: options.onRegenerate,
    });

    return { ...result, ...inputs };
};

export { generateBindings };
