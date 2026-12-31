import { LIBRARY_APPLICATION_ID, resolveReactCompilerOptions } from "@gtkx/config/internal";
import { info } from "@gtkx/utils";
import { defineCommand } from "citty";
import { build as buildApp } from "../builder.js";
import { ensureGeneratedIn } from "../codegen/run-codegen.js";
import { resolveCodegenContext } from "../codegen/store-resolver.js";
import { isGtkxBuildDirectory, prepareBuildOutDir, resolveBuildOutDir } from "../internal/build-output.js";
import { deployOutDirFor } from "../internal/deploy-out-dir.js";
import { configArg, entryArg, resolveCwd, resolveEntry } from "../internal/entry-arg.js";
import { exitOnSignal } from "../internal/exit-on-signal.js";
import { buildLibrary, isLibraryBuildDirectory } from "../internal/library-build.js";

const BUILD_MODE = "production";
const BUILD_COMMAND = { name: "build", forwardsApplicationArgs: false };

const LIBRARY_ENTRY_MESSAGE =
    "A component library has no entry file: gtkx build compiles every module under src. Remove the entry " +
    "argument, or set applicationId in gtkx.config.ts to build an application.";

const build = defineCommand({
    meta: {
        name: "build",
        description: "Build the application for production, or a component library when there is no applicationId",
    },
    args: {
        ...entryArg,
        ...configArg,
        out: {
            type: "string",
            description:
                "Output directory below the project root (default: dist). It must be empty or hold an earlier build",
        },
    },
    async run({ args }) {
        const cwd = resolveCwd(args);

        const context = await resolveCodegenContext(cwd, {
            mode: BUILD_MODE,
            configFile: args.config,
            defaultApplicationId: LIBRARY_APPLICATION_ID,
        });

        if (!context.isApplication && args.entry !== undefined) {
            throw new Error(LIBRARY_ENTRY_MESSAGE);
        }

        const entry = context.isApplication ? resolveEntry(cwd, args.entry, BUILD_COMMAND) : null;
        await ensureGeneratedIn(context, { shouldAnnounce: true, shouldExitOnSignal: true, mode: BUILD_MODE });
        using _signals = exitOnSignal();

        const outDir = resolveBuildOutDir(
            cwd,
            args.out,
            deployOutDirFor(cwd, context.config.deploy?.outDir),
            entry === null ? isLibraryBuildDirectory : isGtkxBuildDirectory,
        );

        using preparedOutput = prepareBuildOutDir(cwd, outDir);

        if (entry === null) {
            info(`Building the component library in ${cwd}`);
            await buildLibrary(cwd, preparedOutput.path, resolveReactCompilerOptions(context.config.reactCompiler));
            preparedOutput.commit();
            info(`Build complete: ${outDir}`);

            return;
        }

        info(`Building ${entry}`);

        const bundlePath = await buildApp({
            entry,
            configFile: context.configFile,
            vite: {
                root: cwd,
                build: { outDir: preparedOutput.path, emptyOutDir: false },
            },
        });

        preparedOutput.commit();
        info(`Build complete: ${bundlePath}`);
    },
});

export { build };
