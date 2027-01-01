import type { ResolvedReactCompilerOptions } from "@gtkx/config/internal";
import type { SourceMapPayload } from "node:module";
import { errorMessage, isPathInside, warn } from "@gtkx/utils";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, extname, join, matchesGlob, relative, resolve } from "node:path";
import { transformWithOxc } from "vite";
import { z } from "zod";
import type { CompilerOutput } from "./react-compiler-cache.js";
import { prepareStorybookFiles } from "../storybook/config.js";
import { WORKER_URL_RE } from "../vite-plugins/asset-specifier.js";
import { bundleStylesheet } from "../vite-plugins/css.js";
import { ADDON_EXTENSION } from "../vite-plugins/is-addon.js";
import { compileSource, isMemoizable } from "../vite-plugins/react-compiler.js";
import { locatedFiles, locatedMessage } from "../vite-plugins/self-contained.js";
import { stripQuery } from "../vite-plugins/strip-query.js";
import { addonLibraries } from "./addon-libraries.js";
import { cleanUpByExit } from "./exit-cleanup.js";
import { listFilesRecursive } from "./list-files.js";
import { createStagingDirectory } from "./output-directory.js";
import { readFileIfExists } from "./read-file.js";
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

type TypeScriptOptions = Record<string, boolean | string | null>;

type TypeScriptProject = Disposable & {
    path: string;
};

const SOURCE_DIR = "src";
const VITEST_DEFAULT_INCLUDE = "**/*.{test,spec}.?(c|m)[jt]s?(x)";
const RELATIVE_SPECIFIER_RE = /^\.\.?\//;
const CSS_RE = /\.css$/i;
const MODULE_RE = /\.(m?)js$/;
const PRESERVED_JSX_RE = /\.jsx$/;
const SOURCE_MAP_COMMENT_RE = /\/\/# sourceMappingURL=.*\s*$/;
const STORE_SPECIFIER_RE = /"[^"]*\.gi-store\/[^/"]+\/(gi|jsx)\/([^/"]+)[^"]*"/g;
const SCRIPT_NAME_ADVICE = "A component library names its scripts by the .js names that tsc gives them.";

const MISSING_TYPESCRIPT_MESSAGE =
    "gtkx build compiles a component library with the project's own TypeScript, which is not installed. " +
    "Add typescript as a development dependency, then run gtkx build again.";

const PRESERVED_JSX_MESSAGE =
    'The jsx option of tsconfig.json is "preserve", which leaves JSX in the modules that tsc writes. ' +
    'Set it to "react-jsx", as in a new project, then run gtkx build again.';

const EMIT_OPTIONS: TypeScriptOptions = {
    noEmit: false,
    emitDeclarationOnly: false,
    composite: false,
    incremental: false,
    declaration: true,
    declarationDir: null,
    tsBuildInfoFile: null,
};

const COMPONENT_OPTIONS: TypeScriptOptions = {
    noCheck: true,
    jsx: "preserve",
    sourceMap: true,
    inlineSourceMap: false,
    inlineSources: true,
};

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

const createTypeScriptProject = (root: string, configuration: object): TypeScriptProject => {
    const path = join(root, `tsconfig.gtkx-${randomUUID()}.json`);
    const remove = cleanUpByExit(() => rmSync(path, { force: true }));
    writeFileSync(path, JSON.stringify(configuration));

    return { path, [Symbol.dispose]: remove };
};

const compileModules = async (
    root: string,
    modules: string[],
    outDir: string,
    options: TypeScriptOptions = {},
): Promise<void> => {
    const sourceDir = join(root, SOURCE_DIR);

    using project = createTypeScriptProject(root, {
        extends: join(root, "tsconfig.json"),
        compilerOptions: { ...EMIT_OPTIONS, rootDir: sourceDir, outDir, ...options },
        include: [...modules, join(sourceDir, "**/*.d.ts")],
    });

    await runLongCliTool({ tool: typescriptCompiler(root), args: ["--project", project.path], options: { cwd: root } });
};

const writeComponent = async (source: string, output: string, { code, map }: CompilerOutput): Promise<void> => {
    const inputMap = map === undefined ? undefined : (JSON.parse(map) as object);
    const lowered = await transformWithOxc(code, source, { lang: "jsx" }, inputMap);

    if (!SOURCE_MAP_COMMENT_RE.test(readFileSync(output, "utf8"))) {
        writeFileSync(output, lowered.code);

        return;
    }

    const file = basename(output);
    const sources = [relative(dirname(output), source)];
    writeFileSync(output, `${lowered.code}//# sourceMappingURL=${file}.map`);
    writeFileSync(`${output}.map`, JSON.stringify({ ...lowered.map, file, sources }));
};

const compileComponent = async (
    compiled: string,
    source: string,
    options: ResolvedReactCompilerOptions,
): Promise<CompilerOutput | undefined> => {
    const code = readFileIfExists(compiled);

    if (code === null || !isMemoizable(code, source, options)) {
        return undefined;
    }

    const inputMap = JSON.parse(readFileSync(`${compiled}.map`, "utf8")) as SourceMapPayload;

    try {
        return await compileSource(code.replace(SOURCE_MAP_COMMENT_RE, ""), source, options, inputMap);
    } catch (error) {
        throw new Error(`The React Compiler failed on ${source}: ${errorMessage(error)}`, { cause: error });
    }
};

const compileComponents = async (
    root: string,
    modules: string[],
    outDir: string,
    options: ResolvedReactCompilerOptions,
): Promise<void> => {
    using staging = createStagingDirectory(root, "components-");
    await compileModules(root, modules, staging.path, COMPONENT_OPTIONS);

    for (const source of modules) {
        const compiled = relative(join(root, SOURCE_DIR), source).replace(/\.(m?)t(sx?)$/, ".$1j$2");
        const output = await compileComponent(join(staging.path, compiled), source, options);

        if (output !== undefined) {
            output.warnings.forEach((warning) => warn(warning));
            await writeComponent(source, join(outDir, compiled.replace(PRESERVED_JSX_RE, ".js")), output);
        }
    }
};

const nameStorePackages = (outDir: string): void => {
    for (const { absPath } of listFilesRecursive(outDir, (name) => DECLARATION_FILE_RE.test(name))) {
        const declaration = readFileSync(absPath, "utf8");
        writeFileSync(absPath, declaration.replaceAll(STORE_SPECIFIER_RE, '"@gtkx/$1/$2"'));
    }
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

const buildLibrary = async (
    root: string,
    outDir: string,
    reactCompiler: ResolvedReactCompilerOptions | null,
): Promise<void> => {
    const sources = await libraryModules(root);
    await compileModules(root, sources, outDir);

    if (listFilesRecursive(outDir, (name) => PRESERVED_JSX_RE.test(name)).length > 0) {
        throw new Error(PRESERVED_JSX_MESSAGE);
    }

    nameStorePackages(outDir);

    if (reactCompiler !== null) {
        await compileComponents(root, sources, outDir, reactCompiler);
    }

    const modules = listFilesRecursive(outDir, (name) => MODULE_RE.test(name)).map(({ absPath }) => absPath);
    copyImportedAssets(root, outDir);
    copyReferencedDeclarations(root, outDir);
    checkLocatedFiles(root, outDir, modules);
};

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
