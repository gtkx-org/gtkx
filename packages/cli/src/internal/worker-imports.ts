import { MagicString } from "magic-string";
import { createRequire, type LoadFnOutput, type RegisterHooksOptions } from "node:module";
import { fileURLToPath } from "node:url";
import { type EcmaScriptModule, type ExportImportName, type ImportName, parseSync } from "oxc-parser";
import { COMMONJS_EXPORTS, withCommonJsExports } from "./commonjs-exports.js";
import { defineEnv } from "./worker-env.js";

type ModuleImport = {
    source: string;
    name: string;
};

/** An ES module that a worker loads in place of one it imports. It exports the `names` that the importer asks for. */
type ImportProxy = {
    url: string;
    format: string | null | undefined;
    names: ReadonlySet<string>;
};

const DEFAULT = "default";
const NAMESPACE = "*";
const STAR_EXPORT = "export *";
const NAMESPACE_SCHEME = "gtkx-namespace:";
const IMPORT_CALL_RE = /^import\s*\(/;
const COMMONJS_EXPORTS_URL = new URL("./commonjs-exports.js", import.meta.url).href;
const UNNAMED_IMPORTS: Map<string, string> = new Map([
    ["All", NAMESPACE],
    ["AllButDefault", STAR_EXPORT],
    ["NamespaceObject", NAMESPACE],
]);

const require = createRequire(import.meta.url);
const importedNames: Map<string, Map<string, Set<string>>> = new Map();
const importProxies: Map<string, ImportProxy> = new Map();

const isCommonJs = (format: string | null | undefined): boolean =>
    format === "commonjs" || format === "commonjs-typescript";

const nameFor = ({ kind, name }: ExportImportName | ImportName): string => name ?? UNNAMED_IMPORTS.get(kind) ?? DEFAULT;

const runtimeImports = ({ staticImports, staticExports }: EcmaScriptModule): ModuleImport[] => [
    ...staticImports.flatMap(({ moduleRequest, entries }) =>
        entries
            .filter((entry) => !entry.isType)
            .map((entry) => ({ source: moduleRequest.value, name: nameFor(entry.importName) })),
    ),
    ...staticExports.flatMap(({ entries }) =>
        entries.flatMap(({ moduleRequest, importName, isType }) =>
            moduleRequest === null || isType ? [] : [{ source: moduleRequest.value, name: nameFor(importName) }],
        ),
    ),
];

const namesBySource = (module: EcmaScriptModule): Map<string, Set<string>> => {
    const names: Map<string, Set<string>> = new Map();

    for (const { source, name } of runtimeImports(module)) {
        if (name !== NAMESPACE) {
            names.getOrInsertComputed(source, () => new Set()).add(name);
        }
    }

    return names;
};

const namespaceRequest = (source: string): string => JSON.stringify(NAMESPACE_SCHEME + source);

/** Makes a module import every namespace as an export of an {@link ImportProxy}, except where it sets attributes. */
const importNamespacesByName = (edited: MagicString, module: EcmaScriptModule): void => {
    const code = edited.original;

    for (const { start, end, moduleRequest, entries } of module.staticImports) {
        const hasNamespace = entries.some(({ importName, isType }) => !isType && nameFor(importName) === NAMESPACE);

        if (hasNamespace && !code.slice(moduleRequest.end, end).includes("{")) {
            const bindings = entries.map(
                ({ importName, localName }) => `${JSON.stringify(nameFor(importName))} as ${localName.value}`,
            );
            edited.overwrite(
                start,
                end,
                `import { ${bindings.join(", ")} } from ${namespaceRequest(moduleRequest.value)};`,
            );
        }
    }

    for (const { start, end, entries } of module.staticExports) {
        for (const { moduleRequest, importName, exportName, isType } of entries) {
            if (moduleRequest !== null && !isType && nameFor(importName) === NAMESPACE) {
                edited.overwrite(
                    start,
                    end,
                    `export { "*" as ${JSON.stringify(exportName.name)} } from ${namespaceRequest(moduleRequest.value)};`,
                );
            }
        }
    }

    for (const { start, end, moduleRequest } of module.dynamicImports) {
        if (
            IMPORT_CALL_RE.test(code.slice(start, moduleRequest.start)) &&
            !code.slice(moduleRequest.end, end).includes(",")
        ) {
            edited.appendRight(moduleRequest.start, `${JSON.stringify(NAMESPACE_SCHEME)} + (`);
            edited.appendLeft(moduleRequest.end, ")");
            edited.appendLeft(end, '.then((module) => module["*"])');
        }
    }
};

/**
 * Prepares a module of the project to run in a worker: records the names it imports and makes it import namespaces
 * through a proxy, both for {@link importProxyHooks}, and defines the `import.meta.env` that it reads.
 */
const prepareModule = (url: string, loaded: LoadFnOutput): LoadFnOutput => {
    const { format, source } = loaded;

    if (source == null || (format !== "module" && format !== "module-typescript")) {
        return loaded;
    }

    const code = typeof source === "string" ? source : new TextDecoder().decode(source);
    const { module } = parseSync(url, code, { lang: format === "module" ? "js" : "ts" });
    importedNames.set(url, namesBySource(module));

    const edited = new MagicString(code);
    importNamespacesByName(edited, module);
    defineEnv(edited, module);

    return { ...loaded, source: edited.toString() };
};

const reexportStatement = (name: string, source: string): string => {
    if (name === STAR_EXPORT) {
        return `export * from ${source};`;
    }

    return name === NAMESPACE
        ? `export * as "*" from ${source};`
        : `export { ${JSON.stringify(name)} } from ${source};`;
};

const commonJsExportStatement = (name: string, index: number, source: string): string => {
    if (name === STAR_EXPORT) {
        return reexportStatement(name, source);
    }

    const local = `export${String(index)}`;
    const value = name === NAMESPACE ? "exports" : `readExport(${JSON.stringify(name)})`;

    return `const ${local} = ${value};\nexport { ${local} as ${JSON.stringify(name)} };`;
};

/**
 * Runs a CommonJS module and lists what it exports. An importer with `export *` needs the names when it links, before
 * its other imports run.
 */
const runCommonJsModule = (url: string): string[] =>
    Object.keys(withCommonJsExports({ [COMMONJS_EXPORTS]: require(fileURLToPath(url)) })).filter(
        (name) => name !== COMMONJS_EXPORTS && name !== DEFAULT,
    );

const renderImportProxy = ({ url, names }: ImportProxy, format: string | null | undefined): string => {
    const source = JSON.stringify(url);

    if (!isCommonJs(format)) {
        return [...names].map((name) => reexportStatement(name, source)).join("\n");
    }

    const exported = new Set([...names, ...(names.has(STAR_EXPORT) ? runCommonJsModule(url) : [])]);

    return [
        `import * as namespace from ${source};`,
        `import { withCommonJsExports } from ${JSON.stringify(COMMONJS_EXPORTS_URL)};`,
        "const exports = withCommonJsExports(namespace);",
        "const readExport = (name) => {",
        "    if (name in exports) return exports[name];",
        `    throw new SyntaxError("The requested module " + ${source} + " does not provide an export named " + name);`,
        "};",
        ...[...exported].map((name, index) => commonJsExportStatement(name, index, source)),
    ].join("\n");
};

/**
 * Lets the modules of a worker import everything that a CommonJS module exports when it runs, as the build does. Node
 * links a worker's modules itself, and finds only the names that it reads in the source of the CommonJS module.
 */
const importProxyHooks: RegisterHooksOptions = {
    resolve(specifier, context, nextResolve) {
        const isNamespace = specifier.startsWith(NAMESPACE_SCHEME);
        const source = isNamespace ? specifier.slice(NAMESPACE_SCHEME.length) : specifier;
        const resolved = nextResolve(source, context);
        const names = new Set(importedNames.get(context.parentURL ?? "")?.get(source));

        if (isNamespace) {
            names.add(NAMESPACE);
        } else if (
            !context.conditions.includes("import") ||
            !(resolved.format == null || isCommonJs(resolved.format)) ||
            names.isSubsetOf(new Set([DEFAULT]))
        ) {
            return resolved;
        }

        const { url, format } = importProxies.get(resolved.url) ?? resolved;
        const proxyUrl = `${url}#gtkx-imports=${encodeURIComponent([...names].join(","))}`;
        importProxies.set(proxyUrl, { url, format, names });

        return { url: proxyUrl, format: "module" };
    },
    load(url, context, nextLoad) {
        const proxy = importProxies.get(url);

        if (proxy === undefined) {
            return nextLoad(url, context);
        }

        const format = proxy.format ?? nextLoad(proxy.url, { ...context, format: null }).format;

        return { format: "module", source: renderImportProxy(proxy, format), shortCircuit: true };
    },
};

export { importProxyHooks, prepareModule };
