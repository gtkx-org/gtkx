import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import type { OverrideSymbolEntry } from "./symbol-page.js";
import { type GirNamespace, namespaceDirectory } from "../gir/namespace.js";
import { renderOverrideExports } from "../store/gi/overrides.js";
import { OVERRIDES_ROOT } from "../store/gi-store.js";

type OverrideExportKind = OverrideSymbolEntry["kind"];

const COMPILER_OPTIONS: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.esnext.d.ts"],
    types: [],
    noEmit: true,
};

const SIGNATURE_FORMAT = ts.TypeFormatFlags.NoTruncation;
const GENERATED_BINDINGS_PREFIX = "@gtkx/gi/";

const barrelPath = (namespace: GirNamespace): string => join(OVERRIDES_ROOT, namespaceDirectory(namespace), "index.ts");

const barrelSource = (namespace: GirNamespace): string | undefined => {
    const index = barrelPath(namespace);
    const exports = renderOverrideExports(namespaceDirectory(namespace));

    if (!existsSync(index) && exports.length === 0) {
        return undefined;
    }

    return [existsSync(index) ? readFileSync(index, "utf8") : "", ...exports].join("\n");
};

const exportKind = (checker: ts.TypeChecker, symbol: ts.Symbol): OverrideExportKind | undefined => {
    if (symbol.flags & ts.SymbolFlags.TypeAlias) {
        return "alias";
    }

    if (symbol.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Variable)) {
        return checker.getTypeOfSymbol(symbol).getCallSignatures().length > 0 ? "function" : "constant";
    }

    return undefined;
};

const aliasDeclaration = (symbol: ts.Symbol): string => {
    const declaration = symbol.declarations?.find(ts.isTypeAliasDeclaration);

    if (declaration === undefined) {
        throw new Error(`The type alias ${symbol.name} has no declaration`);
    }

    return declaration
        .getSourceFile()
        .text.slice(declaration.modifiers?.end ?? declaration.getStart(), declaration.end)
        .trim();
};

const declarationText = (
    checker: ts.TypeChecker,
    name: string,
    symbol: ts.Symbol,
    kind: OverrideExportKind,
): string => {
    if (kind === "alias") {
        return aliasDeclaration(symbol);
    }

    const type = checker.getTypeOfSymbol(symbol);

    if (kind === "constant") {
        return `const ${name}: ${checker.typeToString(type, undefined, SIGNATURE_FORMAT)}`;
    }

    return type
        .getCallSignatures()
        .map((signature) => `function ${name}${checker.signatureToString(signature, undefined, SIGNATURE_FORMAT)}`)
        .join("\n");
};

const moduleExports = (program: ts.Program, namespace: GirNamespace, fileName: string): OverrideSymbolEntry[] => {
    const checker = program.getTypeChecker();
    const source = program.getSourceFile(fileName);
    const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);

    if (moduleSymbol === undefined) {
        throw new Error(`The ${namespace.name} override barrel did not load as a module`);
    }

    return checker.getExportsOfModule(moduleSymbol).flatMap((exported) => {
        const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
        const kind = exportKind(checker, symbol);

        if (kind === undefined) {
            return [];
        }

        return [
            {
                kind,
                namespace,
                name: exported.name,
                doc: ts.displayPartsToString(symbol.getDocumentationComment(checker)),
                declaration: declarationText(checker, exported.name, symbol, kind),
            },
        ];
    });
};

/**
 * Reads what each namespace's `@gtkx/gi` module exports from its overrides: the override index and the override
 * modules the store re-exports. The generated bindings the overrides build on stay unresolved, whether or not a
 * project has generated them, so the result holds the names the overrides declare or take from `@gtkx/runtime`,
 * including the ones that replace a GIR symbol.
 */
const overrideExports = (namespaces: GirNamespace[]): OverrideSymbolEntry[] => {
    const barrels = new Map(
        namespaces.flatMap((namespace) => {
            const source = barrelSource(namespace);

            return source === undefined ? [] : [[barrelPath(namespace), { namespace, source }] as const];
        }),
    );

    if (barrels.size === 0) {
        return [];
    }

    const host = ts.createCompilerHost(COMPILER_OPTIONS);
    const program = ts.createProgram({
        rootNames: [...barrels.keys()],
        options: COMPILER_OPTIONS,
        host: {
            ...host,
            fileExists: (fileName) => barrels.has(fileName) || host.fileExists(fileName),
            readFile: (fileName) => barrels.get(fileName)?.source ?? host.readFile(fileName),
            getSourceFile: (fileName, version, onError, shouldCreateNewSourceFile) => {
                const barrel = barrels.get(fileName);

                return barrel === undefined
                    ? host.getSourceFile(fileName, version, onError, shouldCreateNewSourceFile)
                    : ts.createSourceFile(fileName, barrel.source, version, true);
            },
            resolveModuleNameLiterals: (literals, containingFile) =>
                literals.map((literal) => ({
                    resolvedModule: literal.text.startsWith(GENERATED_BINDINGS_PREFIX)
                        ? undefined
                        : ts.resolveModuleName(literal.text, containingFile, COMPILER_OPTIONS, host).resolvedModule,
                })),
        },
    });

    return [...barrels].flatMap(([fileName, { namespace }]) => moduleExports(program, namespace, fileName));
};

export { overrideExports };
