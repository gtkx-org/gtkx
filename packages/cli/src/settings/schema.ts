import { isPathInside, isPathWithin, sortStrings, toPosixPath, uniqBy } from "@gtkx/utils";
import {
    copyFileSync,
    existsSync,
    globSync,
    mkdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { SourceImport } from "../internal/source-imports.js";
import { I18N_TYPES_FILENAME, i18nTypesPath } from "../i18n/types.js";
import { type ImportScan, scanProjectImports } from "../internal/import-scan.js";
import {
    PROJECT_FILE_EXCLUDES,
    projectImportDirs,
    projectSourceDirs,
    sourcePackageRoots,
} from "../internal/source-imports.js";
import { createRetainedStagingDir, type RetainedStagingDir } from "../internal/staging-dir.js";
import { isBareRelativeAsset, parseIconSpecifier, parseResourceSpecifier } from "../vite-plugins/asset-specifier.js";
import { compileSchemas } from "./compile.js";
import { installedSchemaSpecifier, readInstalledSchema } from "./installed.js";
import { createSchemaResolver, type ParsedSchemaFile, parseSchemaFile, type RawSchemaFile } from "./parser.js";
import { GTKX_SCHEMA_TYPES_HEADER, renderEnvModule, renderSchemaTypes } from "./render.js";

type SchemaEnv = {
    scan: ImportScan;
    emit: () => string[];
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

/** Lists the schema files `imports` name, whether or not they exist. */
const importedSchemaFiles = (imports: SourceImport[]): string[] => {
    const files = imports.map(schemaFileFor).filter((path): path is string => path !== null);

    return sortStrings(new Set(files));
};

/**
 * Lists the existing schema files that `imports`, those of the project at `root`, name: first the ones its source
 * directories import, then the ones only its other modules do, such as its tests.
 */
const projectSchemaFiles = (root: string, imports: SourceImport[]): string[] => {
    const sourceDirs = projectSourceDirs(root);
    const sourceImports = imports.filter(({ importer }) => sourceDirs.some((dir) => isPathWithin(dir, importer)));

    return [...new Set([...importedSchemaFiles(sourceImports), ...importedSchemaFiles(imports)])].filter(existsSync);
};

/** Lists the files of {@link projectSchemaFiles} to compile together: the first of each file name. */
const stagedSchemaFiles = (root: string, imports: SourceImport[]): string[] =>
    uniqBy(projectSchemaFiles(root, imports), (path) => basename(path));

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
const requireStagedSchema = (root: string, imports: SourceImport[], filePath: string): void => {
    const staged = stagedSchemaFiles(root, imports).filter((path) => basename(path) === basename(filePath));

    uniqueSchemaFiles([...staged, filePath]);
};

const stageAndCompileSchemas = (
    schemaFiles: string[],
    staging: RetainedStagingDir = createRetainedStagingDir("schemas"),
): string | null => {
    if (schemaFiles.length === 0) {
        return null;
    }

    const dir = staging.retain();

    try {
        for (const filePath of schemaFiles) {
            stageSchema(dir, filePath);
        }

        compileSchemas(dir);

        return dir;
    } catch (error) {
        staging.release();
        throw error;
    }
};

const stageAndCompileProjectSchemas = (
    root: string,
    staging: RetainedStagingDir,
    dirs?: readonly string[],
): string | null =>
    stageAndCompileSchemas(stagedSchemaFiles(root, scanProjectImports(root, dirs).getImports()), staging);

const schemaEnvPath = (rootDir: string): string => join(rootDir, "node_modules", ".gtkx", "env.d.ts");

const parseSchema = (path: string): RawSchemaFile => parseSchemaFile(path, basename(path));

const readProjectSchema = (root: string, imports: SourceImport[], filePath: string): ParsedSchemaFile => {
    const file = parseSchema(filePath);
    const dependencies = stagedSchemaFiles(root, imports).filter((path) => basename(path) !== file.fileName);

    return createSchemaResolver([...dependencies.map(parseSchema).toReversed(), file])(file);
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

const emitSchemaTypes = (root: string, imports: SourceImport[]): string[] => {
    const schemaFiles = projectSchemaFiles(root, imports);
    const parsed = schemaFiles.map((path) => ({ path, file: parseSchema(path) }));
    const files = parsed.map(({ file }) => file).toReversed();
    const declarations = parsed.map(({ path, file }) => ({
        path: schemaTypesPath(path),
        content: renderSchemaTypes(createSchemaResolver([...files, file])(file)),
    }));

    for (const { path, content } of declarations) {
        writeChanges(path, content);
    }

    return schemaFiles;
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
 * them and returns the schemas it declares: `node_modules/.gtkx/env.d.ts` for asset imports and for the installed
 * schemas `settingsSchemas` names, and a `<name>.gschema.d.xml.ts` beside every GSettings schema a module imports,
 * which TypeScript resolves for an import of the schema under `allowArbitraryExtensions`. It removes the declarations
 * GTKX wrote for schemas that nothing imports any more. A caller that watches the project passes each changed module
 * to `scan.update` and emits again.
 */
const createSchemaEnv = (rootDir: string, settingsSchemas: readonly string[]): SchemaEnv => {
    const scan = scanProjectImports(rootDir, projectImportDirs(rootDir));
    let typedSchemas = findTypedSchemaFiles(rootDir);

    return {
        scan,
        emit: () => {
            const imports = scan.getImports();
            const schemaFiles = emitSchemaTypes(rootDir, imports);
            removeSchemaTypes(typedSchemas.filter((path) => !schemaFiles.includes(path)));
            typedSchemas = schemaFiles;
            emitEnvModule(rootDir, imports, settingsSchemas);
            scan.save();

            return schemaFiles;
        },
    };
};

export {
    SCHEMA_SUFFIX,
    prependSchemaDir,
    stageSchema,
    uniqueSchemaFiles,
    projectRelativeSchemaPath,
    stageAndCompileSchemas,
    stageAndCompileProjectSchemas,
    createSchemaEnv,
    readProjectSchema,
    importedSchemaFiles,
    projectSchemaFiles,
    stagedSchemaFiles,
    requireStagedSchema,
    type SchemaEnv,
};
