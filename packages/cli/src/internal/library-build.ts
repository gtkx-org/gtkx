import { isPathInside } from "@gtkx/utils";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, matchesGlob, relative, resolve } from "node:path";
import { z } from "zod";
import { prepareStorybookFiles } from "../storybook/config.js";
import { WORKER_URL_RE } from "../vite-plugins/asset-specifier.js";
import { bundleStylesheet } from "../vite-plugins/css.js";
import { ADDON_EXTENSION } from "../vite-plugins/is-addon.js";
import { locatedFiles, locatedMessage } from "../vite-plugins/self-contained.js";
import { stripQuery } from "../vite-plugins/strip-query.js";
import { addonLibraries } from "./addon-libraries.js";
import { listFilesRecursive } from "./list-files.js";
import { createStagingDirectory } from "./output-directory.js";
import { runLongCliTool } from "./run-cli-tool.js";
import {
    DECLARATION_FILE_RE,
    declarationImportsIn,
    discoverSourceFiles,
    importsIn,
    type SourceImport,
    sourceLanguage,
} from "./source-imports.js";

type AssetImport = {
    importer: string;
    target: string;
};

const SOURCE_DIR = "src";
const VITEST_DEFAULT_INCLUDE = "**/*.{test,spec}.?(c|m)[jt]s?(x)";
const RELATIVE_SPECIFIER_RE = /^\.\.?\//;
const CSS_RE = /\.css$/i;
const MODULE_RE = /\.(m?)js$/;

const SCRIPT_NAME_ADVICE = "A component library names its scripts by the .js names that tsc gives them.";

const MISSING_TYPESCRIPT_MESSAGE =
    "gtkx build compiles a component library with the project's own TypeScript, which is not installed. " +
    "Add typescript as a development dependency, then run gtkx build again.";

const compilerManifestSchema = z.object({ bin: z.object({ tsc: z.string() }) });

const typescriptCompiler = (root: string): string => {
    let manifest: string;

    try {
        manifest = createRequire(join(root, "package.json")).resolve("typescript/package.json");
    } catch (error) {
        throw new Error(MISSING_TYPESCRIPT_MESSAGE, { cause: error });
    }

    const parsed = compilerManifestSchema.safeParse(JSON.parse(readFileSync(manifest, "utf8")));

    if (!parsed.success) {
        throw new Error(MISSING_TYPESCRIPT_MESSAGE, { cause: parsed.error });
    }

    return resolve(dirname(manifest), parsed.data.bin.tsc);
};

const libraryModules = async (root: string): Promise<string[]> => {
    const { stories } = await prepareStorybookFiles(root);
    const storyFiles = new Set(stories.map(({ id }) => id));

    return discoverSourceFiles(join(root, SOURCE_DIR)).filter(
        (path) => !storyFiles.has(path) && !matchesGlob(relative(root, path), VITEST_DEFAULT_INCLUDE),
    );
};

const compileModules = async (root: string, modules: string[], outDir: string): Promise<void> => {
    using staging = createStagingDirectory(root, "library-");
    const project = join(staging.path, "tsconfig.json");
    const sourceDir = join(root, SOURCE_DIR);
    writeFileSync(
        project,
        JSON.stringify({
            extends: join(root, "tsconfig.json"),
            compilerOptions: { noEmit: false, declaration: true, rootDir: sourceDir, outDir },
            include: [...modules, join(sourceDir, "**/*.d.ts")],
        }),
    );
    await runLongCliTool({ tool: typescriptCompiler(root), args: ["--project", project], options: { cwd: root } });
};

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

const isTypeScriptSource = (path: string): boolean => {
    const language = sourceLanguage(path);

    return language === "ts" || language === "tsx";
};

const declarationPath = (module: string): string => {
    const extension = extname(module);

    return MODULE_RE.test(module)
        ? module.replace(MODULE_RE, ".d.$1ts")
        : `${module.slice(0, module.length - extension.length)}.d${extension}.ts`;
};

const relativeImports = (imports: SourceImport[]): AssetImport[] =>
    imports
        .filter(({ source }) => RELATIVE_SPECIFIER_RE.test(source))
        .map(({ importer, source }) => ({ importer, target: resolve(dirname(importer), stripQuery(source)) }));

const stylesheetImports = (stylesheet: string): AssetImport[] => {
    const { imports, urls } = bundleStylesheet(stylesheet, readFileSync(stylesheet, "utf8"));

    return [...imports, ...urls].map((target) => ({ importer: stylesheet, target }));
};

const addonImports = (addon: string, target: string): AssetImport[] =>
    addonLibraries(addon).map((library) => ({ importer: target, target: join(target, relative(addon, library)) }));

const assetImports = (source: string, target: string): AssetImport[] => {
    if (CSS_RE.test(target)) {
        return stylesheetImports(target);
    }

    return target.endsWith(ADDON_EXTENSION) ? addonImports(source, target) : [];
};

const copyAsset = (root: string, outDir: string, { importer, target }: AssetImport): AssetImport[] => {
    const source = join(root, SOURCE_DIR, relative(outDir, target));
    const subject = `${relative(root, importer)} imports ${relative(root, source)}`;

    if (!isPathInside(outDir, target)) {
        throw new Error(`${subject}, which is outside ${SOURCE_DIR}. Move the file into ${SOURCE_DIR}.`);
    }

    if (existsSync(target)) {
        return [];
    }

    if (!isFile(source)) {
        throw new Error(`${subject}, which does not exist.`);
    }

    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);

    return assetImports(source, target);
};

const isMisnamedWorker = ({ source }: SourceImport): boolean =>
    WORKER_URL_RE.test(source) && isTypeScriptSource(stripQuery(source));

const copyImportedAssets = (root: string, outDir: string): void => {
    const imports = listFilesRecursive(outDir, (name) => sourceLanguage(name) !== undefined).flatMap(({ absPath }) =>
        importsIn(absPath),
    );
    const misnamed = imports.find(isMisnamedWorker);

    if (misnamed !== undefined) {
        throw new Error(`${relative(root, misnamed.importer)} imports ${misnamed.source}. ${SCRIPT_NAME_ADVICE}`);
    }

    const pending = relativeImports(imports);

    for (let request = pending.pop(); request !== undefined; request = pending.pop()) {
        pending.push(...copyAsset(root, outDir, request));
    }
};

const referencedDeclarations = (declaration: string): string[] =>
    relativeImports(declarationImportsIn(declaration)).map(({ target }) => declarationPath(target));

const copyReferencedDeclarations = (root: string, outDir: string): void => {
    const pending = listFilesRecursive(outDir, (name) => DECLARATION_FILE_RE.test(name)).flatMap(({ absPath }) =>
        referencedDeclarations(absPath),
    );

    for (let declaration = pending.pop(); declaration !== undefined; declaration = pending.pop()) {
        const source = join(root, SOURCE_DIR, relative(outDir, declaration));

        if (isPathInside(outDir, declaration) && !existsSync(declaration) && isFile(source)) {
            mkdirSync(dirname(declaration), { recursive: true });
            copyFileSync(source, declaration);
            pending.push(...referencedDeclarations(declaration));
        }
    }
};

/** Refuses a module in `modules` that loads, by a path relative to itself, a file of `src` that is not in `outDir`. */
const checkLocatedFiles = (root: string, outDir: string, modules: string[]): void => {
    for (const module of modules) {
        const leftOut = [...new Set(locatedFiles(module, readFileSync(module, "utf8")))]
            .filter((file) => !existsSync(file))
            .map((file) => join(root, SOURCE_DIR, relative(outDir, file)))
            .filter(existsSync);

        if (leftOut.length > 0) {
            const advice = leftOut.some(isTypeScriptSource) ? ` ${SCRIPT_NAME_ADVICE}` : "";
            throw new Error(locatedMessage(root, module, leftOut) + advice);
        }
    }
};

/**
 * Builds the component library at `root` into `outDir`: the project's own `tsc` compiles each module under `src`,
 * except tests and stories, into a JavaScript file and a declaration file, and the files those modules import, and
 * the declaration files under `src` their declarations refer to, are copied to the same place relative to them.
 * Imports stay as written.
 *
 * @throws If a module loads a file in another way, such as `new URL("./file", import.meta.url)`, and nothing copies it.
 */
const buildLibrary = async (root: string, outDir: string): Promise<void> => {
    await compileModules(root, await libraryModules(root), outDir);
    const modules = listFilesRecursive(outDir, (name) => MODULE_RE.test(name)).map(({ absPath }) => absPath);
    copyImportedAssets(root, outDir);
    copyReferencedDeclarations(root, outDir);
    checkLocatedFiles(root, outDir, modules);
};

/**
 * Tells whether the directory at `path` has the structure of a library build: at least one JavaScript module, each with
 * its declaration file beside it, and no TypeScript source other than declarations. A script that a module imports
 * with a query, such as `?raw`, is a copied file and counts as neither.
 */
const isLibraryBuildDirectory = (path: string): boolean => {
    const files = new Set(listFilesRecursive(path).map(({ absPath }) => absPath));
    const queried = [...files]
        .filter((file) => MODULE_RE.test(file))
        .flatMap(importsIn)
        .filter(({ source }) => stripQuery(source) !== source);
    const compiled = files.difference(new Set(relativeImports(queried).map(({ target }) => target)));
    const modules = [...compiled].filter((file) => MODULE_RE.test(file));

    return (
        modules.length > 0 &&
        modules.every((module) => files.has(declarationPath(module))) &&
        ![...compiled].some(isTypeScriptSource)
    );
};

export { buildLibrary, isLibraryBuildDirectory };
