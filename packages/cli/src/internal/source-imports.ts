import type { ESTree, ParseResult, ParserOptions } from "vite";
import { isPathWithin, sortStringsBy } from "@gtkx/utils";
import { existsSync, globSync, readFileSync, realpathSync } from "node:fs";
import { extname, join, matchesGlob, relative, resolve } from "node:path";
import { parseSync, Visitor } from "vite";
import { applicationSourcePackages } from "./linked-packages.js";

type SourceImport = {
    importer: string;
    source: string;
};

/** What a module imports when it runs. */
type RuntimeImports = {
    sources: ReadonlySet<string>;
    /** Those of `sources` that it takes nothing from and imports only for the effects of running them. */
    effects: ReadonlySet<string>;
};

type SourceLanguage = NonNullable<ParserOptions["lang"]>;
type ParsedModule = ParseResult["module"];

const SOURCE_LANGUAGES: Map<string, SourceLanguage> = new Map([
    [".js", "jsx"],
    [".jsx", "jsx"],
    [".mjs", "jsx"],
    [".mts", "ts"],
    [".ts", "ts"],
    [".tsx", "tsx"],
]);

const SOURCE_ID_RE = /\.(?:[jt]sx?|m[jt]s)(?:\?.*)?$/i;
const DECLARATION_FILE_RE = /\.d(?:\.[^./]+)?\.m?ts$/;
const PROJECT_FILES = "**/{*,.*}";
const PROJECT_FILE_EXCLUDES = [
    "**/{build,coverage,dist,node_modules,out-tsc}/**",
    "**/.gtkx/output-*/**",
    "**/.git/**",
];

const sourceLanguage = (path: string): SourceLanguage | undefined => {
    if (DECLARATION_FILE_RE.test(path)) {
        return undefined;
    }

    return SOURCE_LANGUAGES.get(extname(path).toLowerCase());
};

const SOURCE_DIR = "src";

const sourceDirFor = (root: string): string => {
    const sourceDir = join(root, SOURCE_DIR);

    return existsSync(sourceDir) ? sourceDir : root;
};

const discoverSourceFiles = (dir: string, exclude: readonly string[] = PROJECT_FILE_EXCLUDES): string[] =>
    sortStringsBy(
        globSync(PROJECT_FILES, {
            cwd: dir,
            exclude,
            withFileTypes: true,
        })
            .filter((entry) => entry.isFile())
            .map((entry) => join(entry.parentPath, entry.name))
            .filter((path) => sourceLanguage(path) !== undefined),
        (path) => path,
    );

/** Whether {@link discoverSourceFiles} lists the file at `path` under `dir` while it exists. */
const isSourceFileIn = (dir: string, path: string): boolean => {
    const file = relative(dir, path);

    return (
        isPathWithin(dir, path) &&
        sourceLanguage(path) !== undefined &&
        matchesGlob(file, PROJECT_FILES) &&
        !PROJECT_FILE_EXCLUDES.some((pattern) => matchesGlob(file, pattern))
    );
};

/**
 * Lists the roots of the workspace packages the application at `root` uses from source (see
 * {@link applicationSourcePackages}), each spelled from `root` so paths relative to the application read as they
 * do in the workspace.
 */
const sourcePackageRoots = (root: string): string[] => {
    const project = realpathSync(root);

    return applicationSourcePackages(project).map((directory) => resolve(root, relative(project, directory)));
};

/**
 * Lists the source directories of the application at `root`: its own, then those of the workspace packages it
 * uses from source.
 */
const projectSourceDirs = (root: string, packages: readonly string[] = sourcePackageRoots(root)): string[] => [
    ...new Set([root, ...packages].map(sourceDirFor)),
];

/**
 * Lists the directories whose modules import the project's assets and schemas: the application at `root` as a whole,
 * its tests included, then the source directories of the workspace packages it uses from source.
 */
const projectImportDirs = (root: string): string[] => [
    ...new Set([root, ...sourcePackageRoots(root).map(sourceDirFor)]),
];

const discoverSourceFilesIn = (dirs: readonly string[]): string[] =>
    sortStringsBy([...new Set(dirs.flatMap((dir) => discoverSourceFiles(dir)))], (path) => path);

const staticImportSources = (module: ParsedModule): string[] => [
    ...module.staticImports.map((statement) => statement.moduleRequest.value),
    ...module.staticExports.flatMap((statement) =>
        statement.entries
            .map((entry) => entry.moduleRequest?.value)
            .filter((source): source is string => source !== undefined),
    ),
];

const staticRuntimeImportSources = (module: ParsedModule): string[] => [
    ...module.staticImports
        .filter((statement) => statement.entries.length === 0 || statement.entries.some((entry) => !entry.isType))
        .map((statement) => statement.moduleRequest.value),
    ...module.staticExports.flatMap((statement) =>
        statement.entries
            .filter((entry) => !entry.isType)
            .map((entry) => entry.moduleRequest?.value)
            .filter((source): source is string => source !== undefined),
    ),
];

const templateImportSource = (node: ESTree.TemplateLiteral): string | null => {
    const [quasi] = node.quasis;

    return quasi === undefined || node.expressions.length > 0 ? null : quasi.value.cooked;
};

const literalImportSource = (node: ESTree.Expression): string | null => {
    if (node.type === "TemplateLiteral") {
        return templateImportSource(node);
    }

    return node.type === "Literal" && typeof node.value === "string" ? node.value : null;
};

const collectDynamicImportSources = (program: ESTree.Program, found: string[]): void => {
    new Visitor({
        ImportExpression: (node) => {
            const source = literalImportSource(node.source);

            if (source !== null) {
                found.push(source);
            }
        },
    }).visit(program);
};

const parseSourceWith = (
    path: string,
    code: string,
    staticSources: (module: ParsedModule) => string[],
): SourceImport[] | null => {
    const lang = sourceLanguage(path);

    if (lang === undefined) {
        return [];
    }

    let parsed: ParseResult;

    try {
        parsed = parseSync(path, code, { lang });
    } catch {
        return null;
    }

    if (parsed.errors.length > 0) {
        return null;
    }

    const sources = staticSources(parsed.module);

    if (parsed.module.dynamicImports.length > 0) {
        collectDynamicImportSources(parsed.program, sources);
    }

    return [...new Set(sources)].map((source) => ({ importer: path, source }));
};

const readSource = (path: string): string | null => {
    try {
        return readFileSync(path, "utf8");
    } catch {
        return null;
    }
};

const parseImportsInWith = (path: string, staticSources: (module: ParsedModule) => string[]): SourceImport[] | null => {
    if (sourceLanguage(path) === undefined) {
        return [];
    }

    const code = readSource(path);

    return code === null ? null : parseSourceWith(path, code, staticSources);
};

const parseImportsIn = (path: string): SourceImport[] | null => parseImportsInWith(path, staticImportSources);

const parseRuntimeImportsIn = (path: string): RuntimeImports | null => {
    const effects: Set<string> = new Set();
    const imports = parseImportsInWith(path, (module) => {
        for (const statement of module.staticImports) {
            if (statement.entries.length === 0) {
                effects.add(statement.moduleRequest.value);
            }
        }

        return staticRuntimeImportSources(module);
    });

    return imports && { sources: new Set(imports.map(({ source }) => source)), effects };
};

const importsIn = (path: string): SourceImport[] => parseImportsIn(path) ?? [];

/**
 * Lists the modules the declaration file at `path` refers to: those it imports or re-exports, type-only ones included,
 * and those its `import()` types name.
 */
const declarationImportsIn = (path: string): SourceImport[] => {
    const parsed = parseSync(path, readFileSync(path, "utf8"), { lang: "dts" });
    const sources = staticImportSources(parsed.module);
    new Visitor({
        TSImportType: (node) => {
            sources.push(node.source.value);
        },
    }).visit(parsed.program);

    return [...new Set(sources)].map((source) => ({ importer: path, source }));
};

const importSourcesIn = (path: string, code: string): string[] | null =>
    parseSourceWith(path, code, staticImportSources)?.map((entry) => entry.source) ?? null;

const importKey = (entry: SourceImport): string => `${entry.importer}\0${entry.source}`;

const sortSourceImports = (imports: SourceImport[]): SourceImport[] => sortStringsBy(imports, importKey);

export {
    DECLARATION_FILE_RE,
    declarationImportsIn,
    discoverSourceFiles,
    discoverSourceFilesIn,
    importSourcesIn,
    importsIn,
    isSourceFileIn,
    parseRuntimeImportsIn,
    PROJECT_FILE_EXCLUDES,
    projectImportDirs,
    projectSourceDirs,
    readSource,
    type RuntimeImports,
    SOURCE_ID_RE,
    sortSourceImports,
    sourceDirFor,
    sourceLanguage,
    sourcePackageRoots,
    type SourceImport,
};
