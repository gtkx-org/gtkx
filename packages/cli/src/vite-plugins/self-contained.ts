import type { Plugin, Rollup } from "vite";
import { type NodePath, traverse, type types } from "@babel/core";
import { existsSync, readFileSync, statSync } from "node:fs";
import { builtinModules, isBuiltin } from "node:module";
import { dirname, isAbsolute, join, posix, relative } from "node:path";
import { importSourcesIn } from "../internal/source-imports.js";
import { isInstalled, packageForModule } from "./build-manifest.js";
import { URL_QUERY_RE } from "./built-url.js";
import {
    isGuarded,
    isReachedUnguarded,
    literalString,
    moduleImporters,
    parseModule,
    requiredModules,
} from "./guarded-require.js";
import { isAddon } from "./is-addon.js";
import { bundledAddonMessage, checkRuntimeCopies } from "./native.js";
import { stripQuery } from "./strip-query.js";

type BindingKind = "factory" | "require";
type Scope = NodePath["scope"];
type ResolvedBinding = NonNullable<ReturnType<Scope["getBinding"]>>;

type Load = {
    importer: string;
    specifier: string;
    isBundlerChecked?: boolean;
    isDeferred?: boolean;
    isGuarded?: boolean;
};

type ComputedPath = {
    importer: string;
    expression: string;
};

type LoadScan = {
    requireNames: string[];
    loads: Load[];
    computed: ComputedPath[];
};

type ResolvedLoad = {
    name: string;
    target: string | null;
};

type SettledLoad =
    | { kind: "bundlerChecked" | "leftOut"; name: string; target: string | null }
    | { kind: "located" | "unbundled"; name: string; target: string };

type Importer = {
    id: string;
    isInstalled: boolean;
    isOptional: boolean;
};

type LocatedPath = {
    directory: string;
    segments: NodePath[];
};

type LocationScan = {
    files: string[];
    computed: ComputedPath[];
};

type ChunkText = {
    code: string;
    moduleAt: (path: NodePath) => string;
};

type Check = {
    ctx: Rollup.PluginContext;
    root: string;
    chunk: Rollup.OutputChunk;
    emitted: Set<string>;
    leftOutLoads: Set<string>;
};

const BUILTIN_REQUIRE = String.raw`(?:\$\d+)?(?:\(\)\))?\("(?:node:)?(?:${builtinModules.map((name) => RegExp.escape(name)).join("|")})"\)`;
const COMMONJS_LOAD = String.raw`__require(?!${BUILTIN_REQUIRE})`;
const DYNAMIC_IMPORT = String.raw`\bimport\((?!"(?:\.|node:))`;
const RUNTIME_LOAD = [String.raw`createRequire|import\.meta\W+resolve`, COMMONJS_LOAD, DYNAMIC_IMPORT].join("|");
const REQUIRE_FACTORY = /^createRequire(?:\$\d+)?$/;
const COMMONJS_REQUIRE = /^__require(?:\$\d+)?$/;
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
const URL_KIND = "new-url";
const SCRIPT = /\.[cm]?[jt]sx?$/;
const BOUND_TO_ITS_PLACE = /\brequire\s*\(|\bexports\b|\b__(?:dir|file)name\b|\bimport\.meta\b/;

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

const getInitializer = (binding: ResolvedBinding): NodePath | null => {
    const initializer = binding.path.isVariableDeclarator() ? binding.path.get("init") : null;

    return initializer?.isExpression() ? initializer : null;
};

const bindingKind = (binding: ResolvedBinding, seen: Set<ResolvedBinding>): BindingKind | null => {
    const initializer = seen.has(binding) ? null : getInitializer(binding);

    return initializer === null ? null : expressionKind(initializer, new Set(seen).add(binding));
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

const isResolvingCommonJs = (callee: NodePath): boolean => isCommonJsRequire(resolveTarget(callee) ?? callee);

const assignedValues = (binding: ResolvedBinding): NodePath[] =>
    [
        getInitializer(binding),
        ...binding.constantViolations.map((violation) =>
            violation.isAssignmentExpression() ? violation.get("right") : null,
        ),
    ].filter((value) => value !== null);

const mayResolve = (path: NodePath, seen: Set<ResolvedBinding> = new Set()): boolean => {
    if (isResolvingCallee(path) || isResolvingCommonJs(path)) {
        return true;
    }

    if (path.isConditionalExpression()) {
        return mayResolve(path.get("consequent"), seen) || mayResolve(path.get("alternate"), seen);
    }

    const binding = path.isIdentifier() ? path.scope.getBinding(path.node.name) : undefined;

    if (binding === undefined || seen.has(binding)) {
        return false;
    }

    seen.add(binding);

    return assignedValues(binding).some((value) => mayResolve(value, seen));
};

const sourceText = (code: string, { node }: NodePath): string =>
    code.slice(node.start ?? 0, node.end ?? 0).replaceAll(/\s+/g, " ");

const joinModules = (modules: [string, Rollup.RenderedModule][]): ChunkText => {
    const starts: { id: string; start: number }[] = [];
    let code = "";

    for (const [id, module] of modules) {
        starts.push({ id, start: code.length });
        code += `${module.code ?? ""}\n`;
    }

    return {
        code,
        moduleAt: ({ node }) => starts.findLast(({ start }) => start <= (node.start ?? 0))?.id ?? "",
    };
};

const constructedUrl = (path: NodePath): NodePath => {
    if (path.isMemberExpression()) {
        return constructedUrl(path.get("object"));
    }

    const [argument] =
        path.isCallExpression() && calleeName(path.get("callee")) === URL_TO_PATH ? path.get("arguments") : [];

    return argument === undefined ? path : constructedUrl(argument);
};

const isEmittedUrl = (path: NodePath, { chunk, emitted }: Check, { moduleAt }: ChunkText): boolean => {
    const url = constructedUrl(path);
    const located = url.isNewExpression() ? urlPath(url, chunk.fileName) : null;
    const file = located === null ? null : literalPath(located);

    if (file !== null) {
        return emitted.has(file);
    }

    const binding = path.isIdentifier() ? path.scope.getBinding(path.node.name) : undefined;

    return binding !== undefined && URL_QUERY_RE.test(moduleAt(binding.path));
};

const literalSpecifier = (callee: NodePath, argument: NodePath): string | null =>
    callee.isImport() || isResolvingCommonJs(callee) || isResolvingCallee(callee) ? literalString(argument) : null;

const scanCall = (scan: LoadScan, path: NodePath<types.CallExpression>, check: Check, text: ChunkText): void => {
    const callee = path.get("callee");
    const [argument] = path.get("arguments");

    if (argument === undefined || !(callee.isImport() || mayResolve(callee))) {
        return;
    }

    const importer = text.moduleAt(path);
    const specifier = literalSpecifier(callee, argument);

    if (specifier === null) {
        if (!isEmittedUrl(argument, check, text)) {
            scan.computed.push({ importer, expression: sourceText(text.code, argument) });
        }
    } else if (!callee.isImport() || check.chunk.dynamicImports.includes(specifier)) {
        scan.loads.push({
            importer,
            specifier,
            isBundlerChecked: isResolvingCommonJs(callee),
            isDeferred: path.getFunctionParent() !== null,
            isGuarded: isGuarded(path),
        });
    }
};

const scanLoads = (check: Check, text: ChunkText): LoadScan => {
    const scan: LoadScan = { requireNames: [], loads: [], computed: [] };

    traverse(parseModule(check.chunk.fileName, text.code), {
        CallExpression: (path) => {
            scanCall(scan, path, check, text);
        },
        Program: (path) => {
            scan.requireNames = Object.entries(path.scope.bindings)
                .filter(([, binding]) => bindingKind(binding, new Set()) !== null)
                .map(([name]) => name);
        },
    });

    return scan;
};

const runtimeLoads = (check: Check, requireNames: string[] = []): LoadScan => {
    const mentions = requireNames.map((name) => String.raw`(?<![\w$])${RegExp.escape(name)}(?![\w$])`);
    const canLoad = new RegExp([RUNTIME_LOAD, ...mentions].join("|"));

    const modules = Object.entries(check.chunk.modules).filter(
        ([id, { code }]) => URL_QUERY_RE.test(id) || canLoad.test(code ?? ""),
    );

    const scan = scanLoads(check, joinModules(modules));

    return scan.requireNames.length > requireNames.length ? runtimeLoads(check, scan.requireNames) : scan;
};

const isEmitted = (target: string, emitted: Set<string>): boolean => target === OUTPUT_DIRECTORY || emitted.has(target);

const isReachable = (specifier: string, directory: string, emitted: Set<string>): boolean =>
    isBuiltin(specifier) ||
    (RELATIVE_SPECIFIER.test(specifier) && isEmitted(posix.join(directory, specifier), emitted));

const unresolvedImport = (module: string, specifier: string): Error =>
    new Error(
        `${module} imports ${specifier}, which cannot be resolved. Install the package that provides it or correct the import.`,
    );

const unbundledImports = ({ ctx, root, chunk, emitted }: Check, scanned: Load[]): Load[] =>
    chunk.imports
        .filter((specifier) => !emitted.has(specifier) && !isBuiltin(specifier))
        .flatMap((specifier) => {
            const importers = chunk.moduleIds.filter((id) => ctx.getModuleInfo(id)?.importedIds.includes(specifier));

            return (importers.length === 0 ? [join(root, chunk.fileName)] : importers)
                .filter((importer) =>
                    scanned.every((load) => load.importer !== importer || load.specifier !== specifier),
                )
                .map((importer) => ({ importer, specifier }));
        });

const requiredAddons = (ctx: Rollup.PluginContext, id: string): string[] =>
    (ctx.getModuleInfo(id)?.importedIds ?? []).filter((imported) => isAddon(imported) && existsSync(imported));

const hasShippedAddon = (ctx: Rollup.PluginContext, id: string): boolean =>
    isDependency(id) &&
    [id, ...(ctx.getModuleInfo(id)?.importedIds ?? [])].some((loader) => requiredAddons(ctx, loader).length > 0);

const addonLoads = async ({ ctx, chunk }: Check): Promise<Load[]> => {
    const loads: Load[] = [];
    const addons = chunk.moduleIds.filter(isAddon);

    for (const importer of new Set(addons.flatMap((addon) => moduleImporters(ctx, addon)))) {
        const required = await requiredModules(ctx, importer);
        const isShipped = (addon: string): boolean => isDependency(importer) && existsSync(addon);

        for (const addon of addons.filter((id) => moduleImporters(ctx, id).includes(importer) && !isShipped(id))) {
            loads.push({ importer, specifier: addon, isGuarded: required.get(addon) === true });
        }
    }

    return loads;
};

const isDependency = (id: string): boolean => {
    const source = packageForModule(id);

    return source !== null && isInstalled(source);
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

const bindingLocation = (path: NodePath<types.Identifier>, file: string, seen: Set<ResolvedBinding>): string | null => {
    const binding = path.scope.getBinding(path.node.name);
    const initializer = binding?.constant && !seen.has(binding) ? getInitializer(binding) : null;

    return binding === undefined || initializer === null
        ? null
        : moduleLocation(initializer, file, new Set(seen).add(binding));
};

const convertedLocation = (
    path: NodePath<types.CallExpression>,
    file: string,
    seen: Set<ResolvedBinding>,
): string | null => {
    const [argument] = path.get("arguments");
    const name = calleeName(path.get("callee"));
    const location = argument === undefined ? null : moduleLocation(argument, file, seen);

    if (location === null || name === URL_TO_PATH) {
        return location;
    }

    return name === DIRECTORY_LOCATION ? posix.dirname(location) : null;
};

const moduleLocation = (path: NodePath, file: string, seen: Set<ResolvedBinding> = new Set()): string | null => {
    if (path.isIdentifier()) {
        return bindingLocation(path, file, seen);
    }

    return path.isCallExpression() ? convertedLocation(path, file, seen) : metaLocation(path, file);
};

const urlPath = (path: NodePath<types.NewExpression>, file: string): LocatedPath | null => {
    const [reference, base] = path.get("arguments");

    if (calleeName(path.get("callee")) !== URL_CONSTRUCTOR || reference === undefined || base === undefined) {
        return null;
    }

    const location = moduleLocation(base, file);
    const url = literalString(reference) ?? "";

    if (location === null || URL.canParse(url) || posix.isAbsolute(url)) {
        return null;
    }

    return { directory: posix.dirname(location), segments: [reference] };
};

const joinedPath = (path: NodePath<types.CallExpression>, file: string): LocatedPath | null => {
    const name = calleeName(path.get("callee"));
    const [base, ...segments] = path.get("arguments");

    if (name === null || !PATH_JOINS.has(name) || base === undefined || segments.length === 0) {
        return null;
    }

    const directory = moduleLocation(base, file);

    return directory === null ? null : { directory, segments };
};

const concatenatedPath = (path: NodePath<types.BinaryExpression>, file: string): LocatedPath | null => {
    const directory = path.node.operator === "+" ? moduleLocation(path.get("left"), file) : null;

    return directory === null ? null : { directory, segments: [path.get("right")] };
};

const templatePath = (path: NodePath<types.TemplateLiteral>, file: string): LocatedPath | null => {
    const [base] = path.get("expressions");
    const directory = base === undefined || path.node.quasis[0]?.value.raw !== "" ? null : moduleLocation(base, file);

    return directory === null ? null : { directory, segments: [path] };
};

const literalPath = ({ directory, segments }: LocatedPath): string | null => {
    const names = segments.map(literalString);

    return names.every((name) => name !== null) ? posix.join(directory, ...names) : null;
};

const scanLocations = (id: string, code: string): LocationScan => {
    const scan: LocationScan = { files: [], computed: [] };

    const collect = (path: NodePath, located: LocatedPath | null): void => {
        if (located === null) {
            return;
        }

        const file = literalPath(located);

        if (file === null) {
            scan.computed.push({ importer: id, expression: sourceText(code, path) });
        } else {
            scan.files.push(file);
        }
    };

    traverse(parseModule(id, code), {
        BinaryExpression: (path) => {
            collect(path, concatenatedPath(path, id));
        },
        CallExpression: (path) => {
            collect(path, joinedPath(path, id));
        },
        NewExpression: (path) => {
            collect(path, urlPath(path, id));
        },
        TemplateLiteral: (path) => {
            collect(path, templatePath(path, id));
        },
    });

    return scan;
};

const scanRequiredFiles = (id: string, code: string): string[] => {
    const files: string[] = [];

    traverse(parseModule(id, code), {
        CallExpression: (path) => {
            const [argument] = path.get("arguments");
            const specifier = argument === undefined ? null : literalString(argument);

            if (specifier !== null && RELATIVE_SPECIFIER.test(specifier) && isResolvingCallee(path.get("callee"))) {
                files.push(posix.join(posix.dirname(id), specifier));
            }
        },
    });

    return files;
};

const locatedFiles = (id: string, code: string): string[] =>
    code.includes(MODULE_LOCATION_MARKER) ? [...scanLocations(id, code).files, ...scanRequiredFiles(id, code)] : [];

const unbundledModules = (module: string, chunk: string, specifiers: Set<string>): Error =>
    new Error(
        [
            `${module} resolves ${[...specifiers].toSorted().join(", ")} at runtime from ${chunk},`,
            "so the built app only starts where that resolution succeeds from wherever it was installed.",
            "The artifact may resolve node: builtins and the files the build emits beside it, nothing else:",
            "bundle the module, emit the file, or read the data at build time.",
        ].join(" "),
    );

const leftOutWarning = (root: string, importer: string, leftOut: ResolvedLoad[]): string => {
    const found = leftOut.filter(({ target }) => target !== null);
    const names = new Set((found.length > 0 ? found : leftOut).map(({ name }) => name));

    return [
        `${relative(root, importer)} tries to load ${[...names].toSorted().join(", ")}, which the build leaves out.`,
        ...(found.length > 0 && isDependency(importer)
            ? ["The app stops at start unless the package that needs it has a fallback."]
            : []),
    ].join(" ");
};

const loadKey = (importer: string, specifier: string): string => `${specifier} from ${importer}`;

const locatedWarning = (root: string, importer: string, files: string[]): string =>
    `${relative(root, importer)} loads ${files.map((file) => relative(root, file)).join(", ")}, which the build ` +
    "leaves out. The app fails when that code runs.";

const locatedMessage = (root: string, importer: string, files: string[]): string =>
    [
        locatedWarning(root, importer, files),
        "Built code may load only the files the build emits: import a script's path with ?worker&url and another file's",
        "with ?url, start a worker with new Worker(new URL(...)) or a child process with fork(new URL(...)), or read",
        "the data at build time.",
    ].join(" ");

const isDeferredFileLoad = ({ isInstalled }: Importer, { isDeferred, specifier }: Load): boolean =>
    isInstalled && isDeferred === true && RELATIVE_SPECIFIER.test(specifier);

const settleLoad = async (check: Check, importer: Importer, load: Load): Promise<SettledLoad> => {
    const { ctx, root, leftOutLoads } = check;
    const { specifier } = load;
    const target = (await ctx.resolve(specifier, importer.id))?.id ?? null;
    const name = isAbsolute(specifier) ? relative(root, specifier) : specifier;
    const canStay = load.isGuarded || importer.isOptional;

    if (target !== null && isAddon(target) && !importer.isInstalled) {
        throw new Error(bundledAddonMessage(root, target, importer.id, specifier));
    }

    if (canStay) {
        leftOutLoads.add(loadKey(importer.id, specifier));

        return { kind: "leftOut", name, target };
    }

    if (target !== null) {
        return { kind: isDeferredFileLoad(importer, load) ? "located" : "unbundled", name, target };
    }

    if (!load.isBundlerChecked) {
        throw unresolvedImport(relative(root, importer.id), name);
    }

    return { kind: "bundlerChecked", name, target };
};

const checkLoads = async (check: Check, id: string, loads: Load[]): Promise<void> => {
    const { ctx, root, chunk } = check;

    const importer: Importer = {
        id,
        isInstalled: isDependency(id),
        isOptional: !(await isReachedUnguarded(ctx, id)),
    };

    const settled: SettledLoad[] = [];

    for (const load of loads) {
        settled.push(await settleLoad(check, importer, load));
    }

    const leftOut = settled.filter(({ kind }) => kind === "leftOut");
    const located = new Set(settled.flatMap((load) => (load.kind === "located" ? [load.target] : [])));
    const unbundled = new Set(settled.filter(({ kind }) => kind === "unbundled").map(({ name }) => name));

    if (unbundled.size > 0) {
        throw unbundledModules(relative(root, id), chunk.fileName, unbundled);
    }

    if (leftOut.length > 0 && !hasShippedAddon(ctx, id)) {
        ctx.warn(leftOutWarning(root, id, leftOut));
    }

    if (located.size > 0) {
        ctx.warn(locatedWarning(root, id, [...located]));
    }
};

const bundledTarget = (chunk: Rollup.OutputChunk, id: string, target: string): string =>
    posix.join(posix.dirname(chunk.fileName), posix.relative(posix.dirname(id), target));

const isModuleDirectory = (id: string, path: string): boolean => relative(dirname(id), path) === "";

const checkLocatedFiles = ({ ctx, root, chunk, emitted }: Check, id: string, files: string[]): void => {
    const isInstalled = isDependency(id);

    const missing = [...new Set(files)].filter(
        (file) =>
            existsSync(file) &&
            !isEmitted(bundledTarget(chunk, id, file), emitted) &&
            !(isInstalled && isModuleDirectory(id, file)),
    );

    if (missing.length === 0) {
        return;
    }

    if (isInstalled) {
        ctx.warn(locatedWarning(root, id, missing));

        return;
    }

    throw new Error(locatedMessage(root, id, missing));
};

const isPortableScript = (path: string): boolean => {
    const code = readFileSync(path, "utf8");

    return !BOUND_TO_ITS_PLACE.test(code) && importSourcesIn(path, code)?.every(isBuiltin) === true;
};

const isShippable = (path: string): boolean =>
    statSync(path, { throwIfNoEntry: false })?.isFile() === true && (!SCRIPT.test(path) || isPortableScript(path));

const resolveUrl = (importer: string, url: string): Rollup.PartialResolvedId => {
    const file = join(dirname(importer), stripQuery(url));

    return isDependency(importer) && isShippable(file) ? { id: file } : { id: url, external: true };
};

const checkComputedPaths = ({ ctx, root }: Check, computed: ComputedPath[]): void => {
    for (const [id, [first]] of Map.groupBy(computed, ({ importer }) => importer)) {
        if (first !== undefined && isDependency(id)) {
            ctx.warn(
                `${relative(root, id)} loads files by a path that it builds at run time, ${first.expression}. ` +
                    "The build leaves out the files that it finds this way.",
            );
        }
    }
};

const checkChunk = async (check: Check): Promise<void> => {
    const { chunk, emitted } = check;
    const directory = posix.dirname(chunk.fileName);
    const { loads, computed } = runtimeLoads(check);

    const outside = [...loads, ...unbundledImports(check, loads), ...(await addonLoads(check))].filter(
        ({ specifier }) => !isReachable(specifier, directory, emitted),
    );

    for (const [importer, moduleLoads] of Map.groupBy(outside, (load) => load.importer)) {
        await checkLoads(check, importer, moduleLoads);
    }

    for (const [id, { code }] of Object.entries(chunk.modules)) {
        if (code?.includes(MODULE_LOCATION_MARKER)) {
            const located = scanLocations(id, code);
            checkLocatedFiles(check, id, located.files);
            computed.push(...located.computed);
        }
    }

    checkComputedPaths(check, computed);
};

function gtkxSelfContained(root: string): Plugin {
    const leftOutLoads: Set<string> = new Set();

    return {
        name: "gtkx:self-contained",
        apply: "build",

        onLog(_level, log) {
            if (log.code !== UNRESOLVED_IMPORT || log.id === undefined || log.exporter === undefined) {
                return;
            }

            if (leftOutLoads.has(loadKey(log.id, log.exporter))) {
                return false;
            }

            throw unresolvedImport(relative(root, log.id), log.exporter);
        },

        resolveId: {
            order: "pre",
            handler: (source, importer, { kind }) =>
                kind === URL_KIND && importer !== undefined ? resolveUrl(importer, source) : null,
        },

        async generateBundle(_options, bundle) {
            checkRuntimeCopies(bundle, root);
            const emitted = new Set(Object.keys(bundle));

            for (const chunk of Object.values(bundle)) {
                if (chunk.type === "chunk") {
                    await checkChunk({ ctx: this, root, chunk, emitted, leftOutLoads });
                }
            }
        },
    };
}

export {
    expressionKind,
    getInitializer,
    gtkxSelfContained,
    isDependency,
    locatedFiles,
    locatedMessage,
    moduleLocation,
};
