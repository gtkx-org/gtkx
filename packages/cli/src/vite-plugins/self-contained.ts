import type { Plugin, Rollup } from "vite";
import { type NodePath, type ParseResult, parseSync, traverse, type types } from "@babel/core";
import { existsSync } from "node:fs";
import { isBuiltin } from "node:module";
import { posix, relative } from "node:path";

type BindingKind = "factory" | "module" | "require";

type Scope = NodePath["scope"];

type ResolvedBinding = NonNullable<ReturnType<Scope["getBinding"]>>;

type Scan = {
    sources: string[];
};

type Chunk = {
    fileName: string;
    code: string;
};

const REQUIRE_FACTORY = "createRequire";
const REQUIRE_BINDING = "require";
const RESOLVE_PROPERTY = "resolve";
const MODULE_BUILTINS = new Set(["module", "node:module"]);
const OUTPUT_DIRECTORY = ".";
const RELATIVE_SPECIFIER = /^\.\.?(?:\/|$)/;
const FILE_LOCATIONS = new Set(["url", "filename"]);
const DIRECTORY_LOCATION = "dirname";
const URL_TO_PATH = "fileURLToPath";
const PATH_JOINS = new Set(["join", "resolve"]);
const URL_CONSTRUCTOR = "URL";
const MODULE_LOCATION_MARKER = "import.meta";

const importedName = (path: NodePath): string | null => {
    if (!path.isImportSpecifier()) {
        return null;
    }

    const { imported } = path.node;

    return imported.type === "Identifier" ? imported.name : imported.value;
};

const importKind = (path: NodePath): BindingKind | null => {
    const declaration = path.parentPath;

    if (!declaration?.isImportDeclaration() || !MODULE_BUILTINS.has(declaration.node.source.value)) {
        return null;
    }

    if (importedName(path) === REQUIRE_FACTORY) {
        return "factory";
    }

    return path.isImportNamespaceSpecifier() || path.isImportDefaultSpecifier() ? "module" : null;
};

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

    const next = new Set(seen).add(binding);
    const imported = importKind(binding.path);

    if (imported !== null) {
        return imported;
    }

    if (!binding.path.isVariableDeclarator()) {
        return null;
    }

    const initializer = binding.path.get("init");

    return initializer.isExpression() ? expressionKind(initializer, next) : null;
};

const nameKind = (scope: Scope, name: string, seen: Set<ResolvedBinding>): BindingKind | null => {
    const binding = scope.getBinding(name);

    if (binding !== undefined) {
        return bindingKind(binding, seen);
    }

    if (name === REQUIRE_FACTORY) {
        return "factory";
    }

    return name === REQUIRE_BINDING ? "require" : null;
};

const isModuleExpression = (path: NodePath, seen: Set<ResolvedBinding>): boolean => {
    if (path.isIdentifier()) {
        return nameKind(path.scope, path.node.name, seen) === "module";
    }

    if (!path.isCallExpression()) {
        return false;
    }

    const [source] = path.get("arguments");
    const callee = path.get("callee");
    const sourceName = source === undefined ? null : literalString(source);

    return sourceName !== null && MODULE_BUILTINS.has(sourceName) && isRequireExpression(callee, seen);
};

const isFactoryExpression = (path: NodePath, seen: Set<ResolvedBinding>): boolean => {
    if (path.isIdentifier()) {
        return nameKind(path.scope, path.node.name, seen) === "factory";
    }

    if (!path.isMemberExpression() || memberName(path) !== REQUIRE_FACTORY) {
        return false;
    }

    return isModuleExpression(path.get("object"), seen);
};

const isRequireFactoryCall = (path: NodePath, seen: Set<ResolvedBinding>): boolean => {
    if (!path.isCallExpression()) {
        return false;
    }

    const callee = path.get("callee");

    return isFactoryExpression(callee, seen);
};

const expressionKind = (path: NodePath, seen: Set<ResolvedBinding>): BindingKind | null => {
    if (path.isIdentifier()) {
        return nameKind(path.scope, path.node.name, seen);
    }

    if (isFactoryExpression(path, seen)) {
        return "factory";
    }

    if (isModuleExpression(path, seen)) {
        return "module";
    }

    return isRequireFactoryCall(path, seen) ? "require" : null;
};

const isRequireExpression = (path: NodePath, seen: Set<ResolvedBinding> = new Set()): boolean =>
    isRequireFactoryCall(path, seen) ||
    (path.isIdentifier() && nameKind(path.scope, path.node.name, seen) === "require");

const isResolveMember = (path: NodePath): boolean => {
    if (!path.isMemberExpression() || memberName(path) !== RESOLVE_PROPERTY) {
        return false;
    }

    const object = path.get("object");

    return isImportMeta(object) || isRequireExpression(object);
};

const isResolvingCall = (path: NodePath): boolean => {
    if (!path.isCallExpression()) {
        return false;
    }

    const callee = path.get("callee");

    return isRequireExpression(callee) || isResolveMember(callee);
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

const collectSource = (scan: Scan, source: string | null): void => {
    if (source !== null) {
        scan.sources.push(source);
    }
};

const collectCallSources = (scan: Scan, path: NodePath): void => {
    if (!isResolvingCall(path) || !path.isCallExpression()) {
        return;
    }

    for (const argument of path.get("arguments")) {
        collectSource(scan, literalString(argument));
    }
};

const parseChunk = (chunk: Chunk): ParseResult => {
    const ast = parseSync(chunk.code, {
        ast: true,
        babelrc: false,
        configFile: false,
        filename: chunk.fileName,
        parserOpts: { createImportExpressions: true },
        sourceType: "module",
    });

    if (ast === null) {
        throw new Error(`Cannot inspect ${chunk.fileName}`);
    }

    return ast;
};

const scanChunk = (chunk: Chunk): Scan => {
    const scan: Scan = { sources: [] };

    traverse(parseChunk(chunk), {
        CallExpression: (path) => {
            collectCallSources(scan, path);
        },
        ExportAllDeclaration: (path) => {
            collectSource(scan, path.node.source.value);
        },
        ExportNamedDeclaration: (path) => {
            collectSource(scan, path.node.source?.value ?? null);
        },
        ImportDeclaration: (path) => {
            collectSource(scan, path.node.source.value);
        },
        ImportExpression: (path) => {
            collectSource(scan, literalString(path.get("source")));
        },
    });

    return scan;
};

const isEmitted = (target: string, emitted: Set<string>): boolean => target === OUTPUT_DIRECTORY || emitted.has(target);

const isReachable = (specifier: string, directory: string, emitted: Set<string>): boolean => {
    if (isBuiltin(specifier)) {
        return true;
    }

    return RELATIVE_SPECIFIER.test(specifier) && isEmitted(posix.join(directory, specifier), emitted);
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

const unreachableSpecifiers = (chunk: Chunk, emitted: Set<string>): string[] => {
    const directory = posix.dirname(chunk.fileName);

    return new Set(scanChunk(chunk).sources)
        .values()
        .filter((specifier) => !isReachable(specifier, directory, emitted))
        .toArray()
        .toSorted((left, right) => left.localeCompare(right));
};

type UnresolvedImport = {
    importer: string;
    specifier: string;
};

const findUnresolvedImport = async (
    ctx: Rollup.PluginContext,
    moduleIds: string[],
    specifiers: string[],
): Promise<UnresolvedImport | null> => {
    for (const importer of moduleIds) {
        const info = ctx.getModuleInfo(importer);
        const imported = [...(info?.importedIds ?? []), ...(info?.dynamicallyImportedIds ?? [])];

        for (const specifier of imported.filter((id) => specifiers.includes(id))) {
            if ((await ctx.resolve(specifier, importer)) === null) {
                return { importer, specifier };
            }
        }
    }

    return null;
};

const assertSelfContained = async (
    ctx: Rollup.PluginContext,
    root: string,
    chunk: Rollup.OutputChunk,
    emitted: Set<string>,
): Promise<void> => {
    const specifiers = unreachableSpecifiers(chunk, emitted);

    if (specifiers.length === 0) {
        return;
    }

    const unresolved = await findUnresolvedImport(ctx, chunk.moduleIds, specifiers);

    if (unresolved !== null) {
        throw new Error(
            `${relative(root, unresolved.importer)} imports ${unresolved.specifier}, which cannot be resolved. Install the package that provides it or correct the import.`,
        );
    }

    throw new Error(
        [
            `${chunk.fileName} resolves ${specifiers.join(", ")} at runtime,`,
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
