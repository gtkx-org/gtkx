import type { ConfigLoader } from "@gtkx/config";
import type { ResolvedReactCompilerOptions } from "@gtkx/config/internal";
import type { LoggerEvent } from "babel-plugin-react-compiler";
import type { Plugin, ResolvedConfig, Rolldown, UserConfig } from "vite";
import { createConfigLoader, viteProjectRoot } from "@gtkx/config/internal";
import { applicationSourcePackages } from "../internal/linked-packages.js";
import {
    type CompilerOutput,
    createReactCompilerCache,
    type ReactCompilerCache,
    type SkippedFunction,
} from "../internal/react-compiler-cache.js";
import { SOURCE_ID_RE, sourceLanguage } from "../internal/source-imports.js";
import { stripQuery } from "./strip-query.js";

type ReactCompilerState = {
    cache: ReactCompilerCache | null;
    isTestFile: (path: string) => boolean;
    options: ResolvedReactCompilerOptions | null;
    reported: Set<string>;
    sourceRoots: string[];
};

type BabelToolchain = Awaited<ReturnType<typeof loadBabelToolchain>>;

const NODE_MODULES = /(?:^|\/)node_modules\//;
const MEMOIZABLE_SOURCE = /use[A-Z0-9]|use memo|use forget/;
const JSX_MARK = "<";
const ALL_FUNCTIONS = "all";
const babel: { toolchain: Promise<BabelToolchain> | undefined } = { toolchain: undefined };

const loadBabelToolchain = async () => {
    const [core, preset, plugin] = await Promise.all([
        import("@babel/core"),
        import("@babel/preset-typescript"),
        import("babel-plugin-react-compiler"),
    ]);

    return {
        presetTypescript: preset.default.default ?? preset.default,
        reactCompiler: plugin.default.default ?? plugin.default,
        transformAsync: core.transformAsync,
    };
};

const babelToolchain = (): Promise<BabelToolchain> => (babel.toolchain ??= loadBabelToolchain());

const isProjectSource = (sourceRoots: readonly string[], id: string): boolean => {
    const path = stripQuery(id);

    if (sourceLanguage(path) === undefined) {
        return false;
    }

    if (NODE_MODULES.test(id)) {
        return false;
    }

    return sourceRoots.some((root) => id.startsWith(`${root}/`));
};

const isMemoizable = (code: string, id: string, options: ResolvedReactCompilerOptions): boolean => {
    if (options.compilationMode === ALL_FUNCTIONS || MEMOIZABLE_SOURCE.test(code)) {
        return true;
    }

    return sourceLanguage(stripQuery(id)) !== "ts" && code.includes(JSX_MARK);
};

const skippedFunction = (event: LoggerEvent): SkippedFunction | undefined => {
    if (event.kind === "CompileError" && event.fnLoc !== null) {
        return { line: event.fnLoc.start.line, reason: event.detail.reason };
    }

    if (event.kind === "PipelineError" && event.fnLoc !== null) {
        const [reason = ""] = event.data.split("\n", 1);

        return { line: event.fnLoc.start.line, reason };
    }

    return undefined;
};

const compileSource = async (code: string, id: string, options: ResolvedReactCompilerOptions) => {
    const path = stripQuery(id);
    const language = sourceLanguage(path);

    if (language === undefined) {
        return;
    }

    const toolchain = await babelToolchain();
    const isTypescript = language === "ts" || language === "tsx";
    const hasJsx = language === "jsx" || language === "tsx";
    const skipped: SkippedFunction[] = [];
    const logger = {
        logEvent: (_filename: string | null, event: LoggerEvent) => {
            const skip = skippedFunction(event);

            if (skip !== undefined) {
                skipped.push(skip);
            }
        },
    };

    const result = await toolchain.transformAsync(code, {
        filename: path,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        parserOpts: { plugins: hasJsx ? ["jsx"] : [] },
        presets: isTypescript ? [[toolchain.presetTypescript, { allowDeclareFields: true }]] : [],
        plugins: [[toolchain.reactCompiler, { ...options, logger }]],
    });

    if (!result?.code) {
        return;
    }

    return result.map == null
        ? { code: result.code, skipped }
        : { code: result.code, map: JSON.stringify(result.map), skipped };
};

const reportSkipped = (
    ctx: Pick<Rolldown.PluginContext, "warn">,
    reported: Set<string>,
    path: string,
    skipped: readonly SkippedFunction[],
): void => {
    for (const { line, reason } of skipped) {
        const location = `${path}:${line}`;

        if (!reported.has(location)) {
            reported.add(location);
            ctx.warn(`The React Compiler left the function at ${location} uncompiled: ${reason}`);
        }
    }
};

const cachedSource = async (
    cache: ReactCompilerCache,
    code: string,
    id: string,
    options: ResolvedReactCompilerOptions,
): Promise<CompilerOutput | undefined> => {
    const key = cache.keyFor(code, id);
    const cached = cache.read(key);

    if (cached !== undefined) {
        return cached;
    }

    const compiled = await compileSource(code, id, options);

    if (compiled !== undefined) {
        cache.write(key, compiled);
    }

    return compiled;
};

function gtkxReactCompiler(loadConfig: ConfigLoader = createConfigLoader()): Plugin {
    const state: ReactCompilerState = {
        cache: null,
        isTestFile: () => false,
        options: null,
        reported: new Set(),
        sourceRoots: [],
    };

    return {
        name: "gtkx:react-compiler",
        enforce: "pre",

        async config(config: UserConfig) {
            const resolved = await loadConfig.resolve(viteProjectRoot(config));
            state.options = resolved.reactCompiler;
        },

        configResolved(config: ResolvedConfig) {
            state.sourceRoots = [config.root, ...applicationSourcePackages(config.root)];
            state.cache = state.options === null ? null : createReactCompilerCache(config.cacheDir, state.options);
        },

        /* TODO: Leave test files uncompiled until the React Compiler stops outlining functions that reference a
         * binding of an enclosing function.
         * https://github.com/gtkx-org/gtkx/issues/1205
         */
        configureVitest({ project }) {
            state.isTestFile = (path) => project.matchesTestGlob(path);
        },

        transform: {
            filter: { id: { include: SOURCE_ID_RE, exclude: NODE_MODULES } },

            async handler(code, id) {
                const options = state.options;
                const path = stripQuery(id);

                if (
                    options === null ||
                    !isProjectSource(state.sourceRoots, id) ||
                    state.isTestFile(path) ||
                    !isMemoizable(code, id, options)
                ) {
                    return;
                }

                const cache = state.cache;
                const output = await (cache === null
                    ? compileSource(code, id, options)
                    : cachedSource(cache, code, id, options));

                if (output === undefined) {
                    return;
                }

                const { skipped, ...result } = output;
                reportSkipped(this, state.reported, path, skipped);

                return result;
            },
        },
    };
}

export { gtkxReactCompiler };
