import type { PluginObj, types } from "@babel/core";
import type { ConfigLoader } from "@gtkx/config";
import type { ResolvedReactCompilerOptions } from "@gtkx/config/internal";
import type { LoggerEvent } from "babel-plugin-react-compiler";
import type { Plugin, ResolvedConfig, Rollup, UserConfig } from "vite";
import { createConfigLoader, viteProjectRoot } from "@gtkx/config/internal";
import { SourceMap, type SourceMapPayload, type SourceOrigin } from "node:module";
import { applicationSourcePackages } from "../internal/linked-packages.js";
import {
    type CompilerOutput,
    createReactCompilerCache,
    type ReactCompilerCache,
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

type Rejection = { functionLocation: types.SourceLocation; reason: string; start: types.SourceLocation["start"] };
type BabelToolchain = Awaited<ReturnType<typeof loadBabelToolchain>>;

const NODE_MODULES = /(?:^|\/)node_modules\//;
const MEMOIZABLE_SOURCE = /use[A-Z0-9]|use memo|use forget/;
const JSX_MARK = "<";
const PARSER_PLUGINS = ["decorators", "decoratorAutoAccessors"] as const;
const ALL_FUNCTIONS = "all";

const FORM_HOOK = {
    kind: "hook",
    returnType: {
        kind: "object",
        properties: {
            watch: {
                kind: "function",
                positionalParams: [],
                restParam: "read",
                calleeEffect: "read",
                returnType: { kind: "type", name: "Any" },
                returnValueKind: "mutable",
                knownIncompatible: "`watch()` returns a value that cannot be memoized safely",
            },
        },
    },
};

const INCOMPATIBLE_HOOK = {
    kind: "hook",
    positionalParams: [],
    restParam: "read",
    returnType: { kind: "type", name: "Any" },
    knownIncompatible: "This hook returns functions that cannot be memoized safely",
};

const MODULE_TYPES = new Map<string, unknown>([
    ["@gtkx/forms", { kind: "object", properties: { useForm: FORM_HOOK, useFormContext: FORM_HOOK } }],
    ["react-hook-form", { kind: "object", properties: { useForm: FORM_HOOK } }],
    ["@tanstack/react-table", { kind: "object", properties: { useReactTable: INCOMPATIBLE_HOOK } }],
    ["@tanstack/react-virtual", { kind: "object", properties: { useVirtualizer: INCOMPATIBLE_HOOK } }],
]);

const babel: { toolchain: Promise<BabelToolchain> | undefined } = { toolchain: undefined };

const loadBabelToolchain = async () => {
    const [core, preset, plugin] = await Promise.all([
        import("../internal/babel.js"),
        import("@babel/preset-typescript"),
        import("babel-plugin-react-compiler"),
    ]);

    return {
        presetTypescript: preset.default.default ?? preset.default,
        reactCompiler: plugin.default.default ?? plugin.default,
        transformAsync: core.transformAsync,
        types: core.types,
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

const collectFunctionNames = (
    { getFunctionName }: BabelToolchain["types"],
    names: Map<types.SourceLocation, string>,
): PluginObj => ({
    visitor: {
        Program(program) {
            program.traverse({
                Function({ node, parent }) {
                    const name = getFunctionName(node, parent)?.name;

                    if (node.loc && name !== undefined) {
                        names.set(node.loc, name);
                    }
                },
            });
        },
    },
});

const getRejection = (event: LoggerEvent): Rejection | undefined => {
    if (event.kind === "CompileError" && event.fnLoc !== null) {
        const location = event.detail.primaryLocation();
        const { start } = location === null || typeof location === "symbol" ? event.fnLoc : location;

        return { functionLocation: event.fnLoc, reason: event.detail.reason, start };
    }

    if (event.kind === "PipelineError" && event.fnLoc !== null) {
        const [reason = ""] = event.data.split("\n", 1);

        return { functionLocation: event.fnLoc, reason, start: event.fnLoc.start };
    }

    return undefined;
};

const sourcePosition = (
    { column, line }: types.SourceLocation["start"],
    inputMap: SourceMapPayload | undefined,
): string => {
    const origin: Partial<SourceOrigin> =
        inputMap === undefined ? {} : new SourceMap(inputMap).findOrigin(line, column + 1);

    return `${String(origin.lineNumber ?? line)}:${String(origin.columnNumber ?? column + 1)}`;
};

const createRejectionLogger = (
    path: string,
    names: ReadonlyMap<types.SourceLocation, string>,
    inputMap: SourceMapPayload | undefined,
) => {
    const warnings = new Map<types.SourceLocation, string>();

    const logEvent = (_filename: string | null, event: LoggerEvent) => {
        const rejection = getRejection(event);

        if (rejection === undefined || warnings.has(rejection.functionLocation)) {
            return;
        }

        const { functionLocation, reason, start } = rejection;
        const name = names.get(functionLocation) ?? "a function";
        const location = `${path}:${sourcePosition(start, inputMap)}`;
        warnings.set(functionLocation, `The React Compiler left ${name} uncompiled at ${location}: ${reason}`);
    };

    return { logger: { logEvent }, warnings };
};

const compileSource = async (
    code: string,
    id: string,
    options: ResolvedReactCompilerOptions,
    inputMap?: SourceMapPayload,
): Promise<CompilerOutput | undefined> => {
    const path = stripQuery(id);
    const language = inputMap === undefined ? sourceLanguage(path) : "jsx";

    if (language === undefined) {
        return;
    }

    const toolchain = await babelToolchain();
    const isTypescript = language === "ts" || language === "tsx";
    const hasJsx = language === "jsx" || language === "tsx";
    const names = new Map<types.SourceLocation, string>();
    const { logger, warnings } = createRejectionLogger(path, names, inputMap);

    const result = await toolchain.transformAsync(code, {
        filename: path,
        babelrc: false,
        configFile: false,
        inputSourceMap: inputMap,
        sourceMaps: true,
        parserOpts: { plugins: [...PARSER_PLUGINS, ...(hasJsx ? (["jsx"] as const) : [])] },
        presets: isTypescript ? [[toolchain.presetTypescript, { allowDeclareFields: true }]] : [],
        plugins: [
            collectFunctionNames(toolchain.types, names),
            [
                toolchain.reactCompiler,
                {
                    ...options,
                    environment: { moduleTypeProvider: (name: string) => MODULE_TYPES.get(name) },
                    logger,
                },
            ],
        ],
    });

    if (!result?.code) {
        return;
    }

    const output = { code: result.code, warnings: [...warnings.values()] };

    return result.map == null ? output : { ...output, map: JSON.stringify(result.map) };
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

const compileModule = async (
    ctx: Pick<Rollup.PluginContext, "warn">,
    state: ReactCompilerState,
    code: string,
    id: string,
): Promise<Omit<CompilerOutput, "warnings"> | undefined> => {
    const { cache, options } = state;
    const path = stripQuery(id);

    if (
        options === null ||
        !isProjectSource(state.sourceRoots, id) ||
        state.isTestFile(path) ||
        !isMemoizable(code, id, options)
    ) {
        return;
    }

    const isReported = state.reported.has(path);
    state.reported.add(path);
    const output = await (cache === null ? compileSource(code, id, options) : cachedSource(cache, code, id, options));

    if (output === undefined) {
        return;
    }

    const { warnings, ...result } = output;

    if (!isReported) {
        for (const warning of warnings) {
            ctx.warn(warning);
        }
    }

    return result;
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

        watchChange(id) {
            state.reported.delete(id);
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

            handler(code, id) {
                return compileModule(this, state, code, id);
            },
        },
    };
}

export { compileSource, gtkxReactCompiler, isMemoizable };
