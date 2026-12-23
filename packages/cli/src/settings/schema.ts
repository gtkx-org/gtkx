import { errorMessage, isPathInside, isPathWithin, sortStrings, toPosixPath, uniqBy } from "@gtkx/utils";
import {
    copyFileSync,
    existsSync,
    globSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { createIdResolver, type Environment } from "vite";
import type { SourceImport } from "../internal/source-imports.js";
import { I18N_TYPES_FILENAME, i18nTypesPath } from "../i18n/types.js";
import { type ImportScan, scanProjectImports } from "../internal/import-scan.js";
import {
    PROJECT_FILE_EXCLUDES,
    projectImportDirs,
    projectSourceDirs,
    sourcePackageRoots,
} from "../internal/source-imports.js";
import { type RetainedStagingDir, withStagingDir } from "../internal/staging-dir.js";
import { isBareRelativeAsset, parseIconSpecifier, parseResourceSpecifier } from "../vite-plugins/asset-specifier.js";
import { stripQuery } from "../vite-plugins/strip-query.js";
import { COMPILED_SCHEMAS_FILENAME, compileSchemas } from "./compile.js";
import { installedSchemaSpecifier, readInstalledSchema } from "./installed.js";
import { createSchemaResolver, type ParsedSchemaFile, parseSchemaFile, type RawSchemaFile } from "./parser.js";
import { GTKX_SCHEMA_TYPES_HEADER, renderEnvModule, renderSchemaTypes } from "./render.js";

/** Schema files, each with a module that imports it, unless it was loaded on its own. */
type ImportedSchemas = ReadonlyMap<string, string | undefined>;

type SchemaTypes = {
    /** The schemas the project's modules import. */
    schemaFiles: string[];
    /** Why some of them could not be typed. */
    errors: Error[];
};

type SchemaEnv = {
    scan: ImportScan;
    emit: () => SchemaTypes;
};

const SCHEMA_SUFFIX = ".gschema.xml";
const SCHEMA_TYPES_SUFFIX = ".gschema.d.xml.ts";
const RESOURCE_QUERY = "?resource=";
const ICON_QUERY = "?icon=";

const prependSchemaDir = (dir: string, existing: string | undefined): string => {
    if (existing === undefined || existing.length === 0) {
        return dir;
    }

    if (existing.split(":").includes(dir)) {
        return existing;
    }

    return `${dir}:${existing}`;
};

const stageSchema = (dir: string, filePath: string): void => {
    copyFileSync(filePath, join(dir, basename(filePath)));
};

const projectRelativeSchemaPath = (root: string, filePath: string): string | null => {
    let projectRoot: string;
    let path: string;

    try {
        projectRoot = realpathSync(root);
        path = realpathSync(filePath);
    } catch {
        return null;
    }

    const isProjectSchema =
        isPathInside(projectRoot, path) || sourcePackageRoots(projectRoot).some((dir) => isPathWithin(dir, path));

    return isProjectSchema ? toPosixPath(relative(projectRoot, path)) : null;
};

const isRelativeImport = (source: string): boolean => source.startsWith("./") || source.startsWith("../");

const schemaFileFor = ({ importer, source }: SourceImport): string | null =>
    isRelativeImport(source) && source.endsWith(SCHEMA_SUFFIX) ? resolve(dirname(importer), source) : null;

/** Maps the schema files `imports` name, whether or not they exist, to a module that imports each. */
const importedSchemas = (imports: SourceImport[]): Map<string, string> =>
    new Map(
        imports.flatMap((entry) => {
            const path = schemaFileFor(entry);

            return path === null ? [] : [[path, entry.importer] as const];
        }),
    );

const schemaError = (filePath: string, importer: string | undefined, cause: unknown): Error => {
    const origin = importer === undefined ? "" : `, which ${importer} imports`;

    return new Error(`Cannot use the GSettings schema ${filePath}${origin}: ${errorMessage(cause)}`, { cause });
};

/** Maps the schema files that `imports` name in the source directories of the project at `root`. */
const sourceSchemas = (root: string, imports: SourceImport[]): Map<string, string> => {
    const sourceDirs = projectSourceDirs(root);

    return importedSchemas(imports.filter(({ importer }) => sourceDirs.some((dir) => isPathWithin(dir, importer))));
};

/**
 * Lists the existing schema files that `imports`, those of the project at `root`, name: first the ones its source
 * directories import, then the ones only its other modules do, such as its tests.
 */
const projectSchemaFiles = (root: string, imports: SourceImport[]): string[] => {
    const files = [sourceSchemas(root, imports), importedSchemas(imports)].flatMap((schemas) =>
        sortStrings(schemas.keys()),
    );

    return [...new Set(files)].filter(existsSync);
};

const hasSeveralSchemas = (imports: SourceImport[]): boolean => {
    const schemas = imports.filter(({ source }) => source.endsWith(SCHEMA_SUFFIX));

    return new Set(schemas.map(({ importer, source }) => resolve(dirname(importer), source))).size > 1;
};

/**
 * Lists the existing schema files that the module at `entry` reaches, or none if `imports` name fewer than two, whose
 * order does not matter. It resolves each import as Vite does in `environment`, and skips one that does not resolve:
 * loading its module reports that.
 */
const entrySchemaFiles = async (
    environment: Environment,
    entry: string,
    imports: SourceImport[],
): Promise<string[]> => {
    if (!hasSeveralSchemas(imports)) {
        return [];
    }

    const importsByModule = Map.groupBy(imports, ({ importer }) => importer);
    const resolveId = createIdResolver(environment.getTopLevelConfig());
    const resolveImport = async (source: string, importer?: string): Promise<string[]> => {
        const id = await resolveId(environment, source, importer).catch(() => undefined);

        return id === undefined ? [] : [stripQuery(id)];
    };
    const reached = new Set(await resolveImport(entry));

    for (const path of reached) {
        const sources = importsByModule.get(path) ?? [];
        const resolved = await Promise.all(sources.map(({ source, importer }) => resolveImport(source, importer)));

        for (const target of resolved.flat()) {
            reached.add(target);
        }
    }

    return sortStrings(reached).filter((path) => path.endsWith(SCHEMA_SUFFIX) && existsSync(path));
};

/**
 * Lists the files to compile together: the first of each file name in `entrySchemas`, which {@link entrySchemaFiles}
 * lists, and then in {@link projectSchemaFiles}.
 */
const stagedSchemaFiles = (root: string, imports: SourceImport[], entrySchemas: string[] = []): string[] =>
    uniqBy([...entrySchemas, ...projectSchemaFiles(root, imports)], (path) => basename(path));

const blockedAssetSpecifier = (source: string): string | null => {
    if (!isBareRelativeAsset(source)) {
        return null;
    }

    const separator = source.lastIndexOf("/");
    const name = source.slice(separator + 1);

    if (name.includes("*")) {
        throw new Error(
            `Cannot generate an asset declaration for ${JSON.stringify(source)}: filenames cannot contain *`,
        );
    }

    return `*/${name}`;
};

const resourceModuleSpecifier = (source: string): string | null => {
    const parsed = parseResourceSpecifier(source);
    const queryIndex = source.indexOf(RESOURCE_QUERY);

    if (queryIndex === -1 || typeof parsed?.resourcePath !== "string") {
        return null;
    }

    const query = source.slice(queryIndex);

    if (query.includes("*")) {
        throw new Error(
            `Cannot generate an asset declaration for ${JSON.stringify(source)}: resource paths cannot contain *`,
        );
    }

    return `*${query}`;
};

const iconModuleSpecifier = (source: string): string | null => {
    const parsed = parseIconSpecifier(source);
    const queryIndex = source.indexOf(ICON_QUERY);

    if (queryIndex === -1 || typeof parsed?.iconName !== "string") {
        return null;
    }

    const query = source.slice(queryIndex);

    if (query.includes("*")) {
        throw new Error(
            `Cannot generate an asset declaration for ${JSON.stringify(source)}: icon names cannot contain *`,
        );
    }

    return `*${query}`;
};

const findAssetModuleSpecifiers = (
    imports: SourceImport[],
): { blocked: string[]; icons: string[]; resources: string[] } => {
    const collect = (getSpecifier: (source: string) => string | null): string[] =>
        sortStrings(new Set(imports.map((entry) => getSpecifier(entry.source)).filter((value) => value !== null)));

    return {
        blocked: collect(blockedAssetSpecifier),
        icons: collect(iconModuleSpecifier),
        resources: collect(resourceModuleSpecifier),
    };
};

const canonicalPath = (path: string): string => {
    try {
        return realpathSync(path);
    } catch {
        return resolve(path);
    }
};

const uniqueSchemaFiles = (schemaFiles: string[]): string[] => {
    const owners: Map<string, string> = new Map();
    const canonicalFiles = sortStrings(new Set(schemaFiles.map(canonicalPath)));

    for (const filePath of canonicalFiles) {
        const name = basename(filePath);
        const owner = owners.get(name);

        if (owner === undefined) {
            owners.set(name, filePath);
        } else if (!readFileSync(owner).equals(readFileSync(filePath))) {
            throw new Error(
                `${owner} and ${filePath} are both named ${name} but differ. GSettings schemas are installed by ` +
                    "file name, so copies of a schema must be identical. Make them identical, or rename one.",
            );
        }
    }

    return [...owners.values()];
};

/**
 * Throws unless the schema at `filePath` is the one {@link stagedSchemaFiles} lists under its file name, or an
 * identical copy of it.
 */
const requireStagedSchema = (root: string, imports: SourceImport[], entrySchemas: string[], filePath: string): void => {
    const staged = stagedSchemaFiles(root, imports, entrySchemas).filter(
        (path) => basename(path) === basename(filePath),
    );

    uniqueSchemaFiles([...staged, filePath]);
};

/**
 * Stages the files of `schemaFiles` that compile with those in `dir`, an earlier one first, and maps each other one to
 * the error it causes.
 */
const stageCompatibleSchemas = (dir: string, schemaFiles: string[]): Map<string, unknown> => {
    try {
        for (const filePath of schemaFiles) {
            stageSchema(dir, filePath);
        }

        compileSchemas(dir);

        return new Map();
    } catch (error) {
        for (const filePath of schemaFiles) {
            rmSync(join(dir, basename(filePath)), { force: true });
        }

        if (schemaFiles.length === 1) {
            return new Map(schemaFiles.map((filePath) => [filePath, error]));
        }
    }

    const rejected = new Map(schemaFiles.flatMap((filePath) => [...stageCompatibleSchemas(dir, [filePath])]));

    return rejected.size < schemaFiles.length ? stageCompatibleSchemas(dir, [...rejected.keys()]) : rejected;
};

/**
 * Compiles the first of each file name in `schemaFiles` and passes the folder with the result to `use`. A schema that
 * does not compile with those before it is left out, unless it is in `loaded`: then this throws an error that names
 * the module that imports it.
 */
const withCompiledSchemas = <T>(schemaFiles: string[], loaded: ImportedSchemas, use: (dir: string) => T): T =>
    withStagingDir("schemas-compile", (dir) => {
        const files = uniqBy(schemaFiles, (path) => basename(path));

        for (const [filePath, error] of stageCompatibleSchemas(dir, files)) {
            if (loaded.has(filePath)) {
                throw schemaError(filePath, loaded.get(filePath), error);
            }
        }

        return use(dir);
    });

/** Replaces the compiled schemas in `target` with those of {@link withCompiledSchemas}. */
const compileSchemaFiles = (target: string, schemaFiles: string[], loaded: ImportedSchemas): void => {
    withCompiledSchemas(schemaFiles, loaded, (dir) => {
        const compiled = join(dir, COMPILED_SCHEMAS_FILENAME);

        if (existsSync(compiled)) {
            renameSync(compiled, join(target, COMPILED_SCHEMAS_FILENAME));
        }
    });
};

const stageAndCompileProjectSchemas = (
    root: string,
    staging: RetainedStagingDir,
    dirs?: readonly string[],
): string | null => {
    const schemaFiles = stagedSchemaFiles(root, scanProjectImports(root, dirs).getImports());

    if (schemaFiles.length === 0) {
        return null;
    }

    const dir = staging.retain();
    compileSchemaFiles(dir, schemaFiles, new Map());

    return dir;
};

const schemaEnvPath = (rootDir: string): string => join(rootDir, "node_modules", ".gtkx", "env.d.ts");

const parseSchema = (path: string): RawSchemaFile => parseSchemaFile(path, basename(path));

const parseSchemaOrNull = (path: string): RawSchemaFile | null => {
    try {
        return parseSchema(path);
    } catch {
        return null;
    }
};

const readProjectSchema = (
    root: string,
    imports: SourceImport[],
    entrySchemas: string[],
    filePath: string,
): ParsedSchemaFile => {
    const file = parseSchema(filePath);
    const dependencies = stagedSchemaFiles(root, imports, entrySchemas)
        .filter((path) => basename(path) !== file.fileName)
        .map(parseSchemaOrNull)
        .filter((dependency) => dependency !== null);

    return createSchemaResolver([...dependencies.toReversed(), file])(file);
};

const readFileOrNull = (path: string): string | null => {
    try {
        return readFileSync(path, "utf8");
    } catch {
        return null;
    }
};

const writeChanges = (path: string, content: string): void => {
    if (readFileOrNull(path) === content) {
        return;
    }

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
};

const schemaTypesPath = (schemaFile: string): string =>
    `${schemaFile.slice(0, -SCHEMA_SUFFIX.length)}${SCHEMA_TYPES_SUFFIX}`;

const schemaPath = (typesFile: string): string => `${typesFile.slice(0, -SCHEMA_TYPES_SUFFIX.length)}${SCHEMA_SUFFIX}`;

const findTypedSchemaFiles = (root: string): string[] =>
    [root, ...sourcePackageRoots(root)].flatMap((dir) =>
        globSync(`**/*${SCHEMA_TYPES_SUFFIX}`, { cwd: dir, exclude: PROJECT_FILE_EXCLUDES }).map((path) =>
            schemaPath(join(dir, path)),
        ),
    );

const removeSchemaTypes = (schemaFiles: string[]): void => {
    for (const path of schemaFiles.map(schemaTypesPath)) {
        if (readFileOrNull(path)?.startsWith(GTKX_SCHEMA_TYPES_HEADER)) {
            rmSync(path, { force: true });
        }
    }
};

const emitSchemaTypes = (root: string, imports: SourceImport[]): SchemaTypes => {
    const importers = importedSchemas(imports);
    const schemaFiles = projectSchemaFiles(root, imports);
    const errors: Error[] = [];
    const attempt = <T>(path: string, read: () => T): T[] => {
        try {
            return [read()];
        } catch (error) {
            errors.push(schemaError(path, importers.get(path), error));

            return [];
        }
    };
    const parsed = schemaFiles.flatMap((path) => attempt(path, () => ({ path, file: parseSchema(path) })));
    const files = parsed.map(({ file }) => file).toReversed();
    const declarations = parsed.flatMap(({ path, file }) =>
        attempt(path, () => ({
            path: schemaTypesPath(path),
            content: renderSchemaTypes(createSchemaResolver([...files, file])(file)),
        })),
    );

    for (const { path, content } of declarations) {
        writeChanges(path, content);
    }

    return { schemaFiles, errors };
};

const emitEnvModule = (root: string, imports: SourceImport[], settingsSchemas: readonly string[]): void => {
    const installedSchemas = settingsSchemas.map((id) => ({
        specifier: installedSchemaSpecifier(id),
        file: readInstalledSchema(id),
    }));
    const references = existsSync(i18nTypesPath(root)) ? [`./${I18N_TYPES_FILENAME}`] : [];

    writeChanges(
        schemaEnvPath(root),
        renderEnvModule(findAssetModuleSpecifiers(imports), { references, installedSchemas }),
    );
};

/**
 * Scans the modules of the project at `rootDir`, tests included, for the import declarations it needs. `emit` writes
 * them: `node_modules/.gtkx/env.d.ts` for asset imports and for the installed schemas `settingsSchemas` names, and a
 * `<name>.gschema.d.xml.ts` beside every GSettings schema a module imports, which TypeScript resolves for an import of
 * the schema under `allowArbitraryExtensions`. A schema that cannot be typed keeps the declarations it last had. `emit`
 * removes the declarations GTKX wrote for schemas that nothing imports any more. A caller that watches the project
 * passes each changed module to `scan.update` and emits again.
 */
const createSchemaEnv = (rootDir: string, settingsSchemas: readonly string[]): SchemaEnv => {
    const scan = scanProjectImports(rootDir, projectImportDirs(rootDir));
    let typedSchemas = findTypedSchemaFiles(rootDir);

    return {
        scan,
        emit: () => {
            const imports = scan.getImports();
            const types = emitSchemaTypes(rootDir, imports);
            removeSchemaTypes(typedSchemas.filter((path) => !types.schemaFiles.includes(path)));
            typedSchemas = types.schemaFiles;
            emitEnvModule(rootDir, imports, settingsSchemas);
            scan.save();

            return types;
        },
    };
};

export {
    type ImportedSchemas,
    SCHEMA_SUFFIX,
    prependSchemaDir,
    schemaError,
    uniqueSchemaFiles,
    projectRelativeSchemaPath,
    withCompiledSchemas,
    compileSchemaFiles,
    stageAndCompileProjectSchemas,
    createSchemaEnv,
    readProjectSchema,
    importedSchemas,
    sourceSchemas,
    projectSchemaFiles,
    entrySchemaFiles,
    stagedSchemaFiles,
    requireStagedSchema,
    type SchemaEnv,
};
