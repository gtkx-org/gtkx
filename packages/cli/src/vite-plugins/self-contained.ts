import type { Plugin, Rollup } from "vite";
import { type NodePath, type ParseResult, parseSync, traverse, type types } from "@babel/core";
import { existsSync } from "node:fs";
import { isBuiltin } from "node:module";
import { posix, relative } from "node:path";

type BindingKind = "factory" | "require";

type Scope = NodePath["scope"];

type ResolvedBinding = NonNullable<ReturnType<Scope["getBinding"]>>;

type Chunk = {
    fileName: string;
    code: string;
};

type ImportRequest = {
    specifier: string;
    importer: string | undefined;
};

type ResolutionScan = {
    requireNames: string[];
    specifiers: string[];
};

const RUNTIME_RESOLUTION = String.raw`createRequire|import\.meta\W+resolve`;
const REQUIRE_FACTORY = /^createRequire(?:\$\d+)?$/;
const COMMONJS_REQUIRE = /^__require(?:\$\d+)?$/;
const COMMONJS_RESOLUTION = /__require(?:\$\d+)?\W+resolve/;
const RESOLVE_PROPERTY = "resolve";
const OUTPUT_DIRECTORY = ".";
const RELATIVE_SPECIFIER = /^\.\.?(?:\/|$)/;
const FILE_LOCATIONS = new Set(["url", "filename"]);
const DIRECTORY_LOCATION = "dirname";
const URL_TO_PATH = "fileURLToPath";
const PATH_JOINS = new Set(["join", "resolve"]);
const URL_CONSTRUCTOR = "URL";
const MODULE_LOCATION_MARKER = "import.meta";
const UNRESOLVED_IMPORT = "UNRESOLVED_IMPORT";

const memberName = (path: NodePath): string | null => {
    if (!path.isMemberExpression()) {
        return null;
    }

    const property = path.get("property");

    if (path.node.computed) {
        return property.isStringLiteral() ? property.node.value : null;
    }

    return property.isIdentifier() ? property.node.name : null;
};

const isImportMeta = (path: NodePath): boolean =>
    path.isMetaProperty() && path.node.meta.name === "import" && path.node.property.name === "meta";

const bindingKind = (binding: ResolvedBinding, seen: Set<ResolvedBinding>): BindingKind | null => {
    if (seen.has(binding)) {
        return null;
    }

    const initializer = binding.path.isVariableDeclarator() ? binding.path.get("init") : null;

    return initializer?.isExpression() ? expressionKind(initializer, new Set(seen).add(binding)) : null;
};

const expressionKind = (path: NodePath, seen: Set<ResolvedBinding> = new Set()): BindingKind | null => {
    const name = calleeName(path);

    if (name !== null && REQUIRE_FACTORY.test(name)) {
        return "factory";
    }

    if (path.isCallExpression()) {
        return expressionKind(path.get("callee"), seen) === "factory" ? "require" : null;
    }

    const binding = path.isIdentifier() ? path.scope.getBinding(path.node.name) : undefined;

    return binding === undefined ? null : bindingKind(binding, seen);
};

const resolveTarget = (callee: NodePath): NodePath | null =>
    callee.isMemberExpression() && memberName(callee) === RESOLVE_PROPERTY ? callee.get("object") : null;

const isResolvingCallee = (callee: NodePath): boolean => {
    const target = resolveTarget(callee);

    return expressionKind(target ?? callee) === "require" || (target !== null && isImportMeta(target));
};

const isCommonJsRequire = (path: NodePath): boolean =>
    path.isCallExpression()
        ? path.node.arguments.length === 0 && isCommonJsRequire(path.get("callee"))
        : COMMONJS_REQUIRE.test(calleeName(path) ?? "");

const isCommonJsResolution = (callee: NodePath): boolean => {
    const target = resolveTarget(callee);

    return target !== null && isCommonJsRequire(target);
};

const literalString = (path: NodePath): string | null => {
    if (path.isStringLiteral()) {
        return path.node.value;
    }

    if (!path.isTemplateLiteral() || path.node.expressions.length > 0) {
        return null;
    }

    return path.node.quasis[0]?.value.cooked ?? null;
};

const literalArguments = (path: NodePath<types.CallExpression>): string[] =>
    path
        .get("arguments")
        .map(literalString)
        .filter((argument) => argument !== null);

const parseChunk = (chunk: Chunk): ParseResult => {
    const ast = parseSync(chunk.code, {
        ast: true,
        babelrc: false,
        configFile: false,
        filename: chunk.fileName,
        sourceType: "module",
    });

    if (ast === null) {
        throw new Error(`Cannot inspect ${chunk.fileName}`);
    }

    return ast;
};

const scanResolutions = (chunk: Chunk): ResolutionScan => {
    const scan: ResolutionScan = { requireNames: [], specifiers: [] };

    traverse(parseChunk(chunk), {
        CallExpression: (path) => {
            if (isResolvingCallee(path.get("callee"))) {
                scan.specifiers.push(...literalArguments(path));
            }
        },
        Program: (path) => {
            scan.requireNames = Object.entries(path.scope.bindings)
                .filter(([, binding]) => bindingKind(binding, new Set()) !== null)
                .map(([name]) => name);
        },
    });

    return scan;
};

/** Lists the literal specifiers that the modules of `chunk` resolve through `createRequire` or `import.meta.resolve`. */
const resolvedSpecifiers = (chunk: Rollup.OutputChunk, requireNames: string[] = []): string[] => {
    const mentions = requireNames.map((name) => String.raw`(?<![\w$])${RegExp.escape(name)}(?![\w$])`);
    const canResolve = new RegExp([RUNTIME_RESOLUTION, ...mentions].join("|"));
    const code = Object.values(chunk.modules)
        .map((module) => module.code ?? "")
        .filter((moduleCode) => canResolve.test(moduleCode))
        .join("\n");
    const scan = scanResolutions({ fileName: chunk.fileName, code });

    return scan.requireNames.length > requireNames.length
        ? resolvedSpecifiers(chunk, scan.requireNames)
        : scan.specifiers;
};

const isEmitted = (target: string, emitted: Set<string>): boolean => target === OUTPUT_DIRECTORY || emitted.has(target);

const isReachable = (specifier: string, directory: string, emitted: Set<string>): boolean =>
    isBuiltin(specifier) ||
    (RELATIVE_SPECIFIER.test(specifier) && isEmitted(posix.join(directory, specifier), emitted));

const unresolvedImport = (root: string, importer: string, specifier: string): Error =>
    new Error(
        `${relative(root, importer)} imports ${specifier}, which cannot be resolved. Install the package that provides it or correct the import.`,
    );

const importerFor = (ctx: Rollup.PluginContext, chunk: Rollup.OutputChunk, specifier: string): string | undefined =>
    chunk.moduleIds.find((id) => {
        const info = ctx.getModuleInfo(id);

        return info?.importedIds.includes(specifier) || info?.dynamicallyImportedIds.includes(specifier);
    });

const commonJsResolutions = (importer: string, code: string): ImportRequest[] => {
    const requests: ImportRequest[] = [];

    traverse(parseChunk({ fileName: importer, code }), {
        CallExpression: (path) => {
            if (isCommonJsResolution(path.get("callee"))) {
                requests.push(...literalArguments(path).map((specifier) => ({ specifier, importer })));
            }
        },
    });

    return requests;
};

const importRequests = (ctx: Rollup.PluginContext, chunk: Rollup.OutputChunk): ImportRequest[] => [
    ...[...chunk.imports, ...chunk.dynamicImports].map((specifier) => ({
        specifier,
        importer: importerFor(ctx, chunk, specifier),
    })),
    ...Object.entries(chunk.modules).flatMap(([id, { code }]) =>
        code !== null && COMMONJS_RESOLUTION.test(code) ? commonJsResolutions(id, code) : [],
    ),
];

/**
 * Lists the modules that `chunk` imports, or that its CommonJS modules require or resolve, and the build does not
 * bundle. A missing module that is not imported dynamically is left out: the bundler logs it unless a `try` handles it.
 */
const unbundledImports = async (
    ctx: Rollup.PluginContext,
    root: string,
    chunk: Rollup.OutputChunk,
    emitted: Set<string>,
): Promise<string[]> => {
    const directory = posix.dirname(chunk.fileName);
    const unbundled: string[] = [];

    for (const { specifier, importer } of importRequests(ctx, chunk)) {
        if (emitted.has(specifier) || isReachable(specifier, directory, emitted)) {
            continue;
        }

        if (importer === undefined || (await ctx.resolve(specifier, importer)) !== null) {
            unbundled.push(specifier);
        } else if (chunk.dynamicImports.includes(specifier)) {
            throw unresolvedImport(root, importer, specifier);
        }
    }

    return unbundled;
};

const calleeName = (path: NodePath): string | null => {
    const callee = path.isSequenceExpression() ? path.get("expressions").at(-1) : path;

    if (callee === undefined) {
        return null;
    }

    return callee.isIdentifier() ? callee.node.name : memberName(callee);
};

const metaLocation = (path: NodePath, file: string): string | null => {
    if (!path.isMemberExpression() || !isImportMeta(path.get("object"))) {
        return null;
    }

    const name = memberName(path);

    if (name !== null && FILE_LOCATIONS.has(name)) {
        return file;
    }

    return name === DIRECTORY_LOCATION ? posix.dirname(file) : null;
};

const moduleLocation = (path: NodePath, file: string, seen: Set<ResolvedBinding> = new Set()): string | null => {
    if (path.isIdentifier()) {
        const binding = path.scope.getBinding(path.node.name);

        if (binding === undefined || !binding.constant || seen.has(binding) || !binding.path.isVariableDeclarator()) {
            return null;
        }

        const initializer = binding.path.get("init");

        return initializer.isExpression() ? moduleLocation(initializer, file, new Set(seen).add(binding)) : null;
    }

    if (!path.isCallExpression()) {
        return metaLocation(path, file);
    }

    const [argument] = path.get("arguments");
    const name = calleeName(path.get("callee"));
    const location = argument === undefined ? null : moduleLocation(argument, file, seen);

    if (location === null || name === URL_TO_PATH) {
        return location;
    }

    return name === DIRECTORY_LOCATION ? posix.dirname(location) : null;
};

const urlTarget = (path: NodePath<types.NewExpression>, file: string): string | null => {
    const [reference, base] = path.get("arguments");

    if (calleeName(path.get("callee")) !== URL_CONSTRUCTOR || reference === undefined || base === undefined) {
        return null;
    }

    const relativeUrl = literalString(reference);
    const location = moduleLocation(base, file);

    if (relativeUrl === null || location === null || URL.canParse(relativeUrl) || posix.isAbsolute(relativeUrl)) {
        return null;
    }

    return posix.join(posix.dirname(location), relativeUrl);
};

const joinTarget = (path: NodePath<types.CallExpression>, file: string): string | null => {
    const name = calleeName(path.get("callee"));
    const [base, ...rest] = path.get("arguments");
    const segments = rest.map(literalString);

    if (name === null || !PATH_JOINS.has(name) || base === undefined || segments.length === 0) {
        return null;
    }

    const location = moduleLocation(base, file);

    if (location === null || !segments.every((segment) => segment !== null)) {
        return null;
    }

    return posix.join(location, ...segments);
};

const concatenationTarget = (path: NodePath<types.BinaryExpression>, file: string): string | null => {
    if (path.node.operator !== "+") {
        return null;
    }

    const location = moduleLocation(path.get("left"), file);
    const segment = literalString(path.get("right"));

    return location === null || segment === null ? null : posix.join(location, segment);
};

const locatedFiles = (module: Chunk): string[] => {
    const file = module.fileName;
    const located: string[] = [];
    const collect = (target: string | null): void => {
        if (target !== null) {
            located.push(target);
        }
    };

    traverse(parseChunk(module), {
        BinaryExpression: (path) => {
            collect(concatenationTarget(path, file));
        },
        CallExpression: (path) => {
            collect(joinTarget(path, file));
        },
        NewExpression: (path) => {
            collect(urlTarget(path, file));
        },
    });

    return located;
};

const assertSelfContained = async (
    ctx: Rollup.PluginContext,
    root: string,
    chunk: Rollup.OutputChunk,
    emitted: Set<string>,
): Promise<void> => {
    const directory = posix.dirname(chunk.fileName);
    const unreachable = resolvedSpecifiers(chunk).filter((specifier) => !isReachable(specifier, directory, emitted));
    const specifiers = new Set([...(await unbundledImports(ctx, root, chunk, emitted)), ...unreachable]);

    if (specifiers.size === 0) {
        return;
    }

    throw new Error(
        [
            `${chunk.fileName} resolves ${[...specifiers].toSorted().join(", ")} at runtime,`,
            "so the built app only starts where that resolution succeeds from wherever it was installed.",
            "The artifact may resolve node: builtins and the files the build emits beside it, nothing else:",
            "bundle the module, emit the file, or read the data at build time.",
        ].join(" "),
    );
};

const bundledTarget = (chunk: Rollup.OutputChunk, id: string, target: string): string =>
    posix.join(posix.dirname(chunk.fileName), posix.relative(posix.dirname(id), target));

const assertLocatedFilesEmitted = (root: string, chunk: Rollup.OutputChunk, emitted: Set<string>): void => {
    for (const [id, { code }] of Object.entries(chunk.modules)) {
        if (code === null || !code.includes(MODULE_LOCATION_MARKER)) {
            continue;
        }

        const missing = new Set(locatedFiles({ fileName: id, code }))
            .values()
            .filter((target) => existsSync(target) && !isEmitted(bundledTarget(chunk, id, target), emitted))
            .map((target) => relative(root, target))
            .toArray();

        if (missing.length > 0) {
            throw new Error(
                [
                    `${relative(root, id)} loads ${missing.join(", ")}, which the build does not emit beside`,
                    `${chunk.fileName}. The built app fails when that code runs.`,
                    "Bundled code may load only the files the build emits: import a file with ?url,",
                    "start a worker with new Worker(new URL(...)), or read the data at build time.",
                ].join(" "),
            );
        }
    }
};

function gtkxSelfContained(root: string): Plugin {
    return {
        name: "gtkx:self-contained",
        apply: "build",

        onLog(_level, log) {
            if (log.code === UNRESOLVED_IMPORT && log.id !== undefined && log.exporter !== undefined) {
                throw unresolvedImport(root, log.id, log.exporter);
            }
        },

        async generateBundle(_options, bundle) {
            const emitted = new Set(Object.keys(bundle));

            for (const output of Object.values(bundle)) {
                if (output.type === "chunk") {
                    await assertSelfContained(this, root, output, emitted);
                    assertLocatedFilesEmitted(root, output, emitted);
                }
            }
        },
    };
}

export { gtkxSelfContained };
