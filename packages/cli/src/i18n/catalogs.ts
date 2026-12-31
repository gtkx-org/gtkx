import { declaredTranslationDomain } from "@gtkx/config/internal";
import { warn } from "@gtkx/utils";
import { type GetTextTranslation, type GetTextTranslationRecord, type GetTextTranslations, po } from "gettext-parser";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readPackageManifest } from "../deploy/settings/package-manifest.js";
import { libraryPackages } from "../internal/linked-packages.js";
import { createStagingDirectory } from "../internal/output-directory.js";
import { runCliTool } from "../internal/run-cli-tool.js";
import { projectSourceDirs, sourcePackageRoots } from "../internal/source-imports.js";
import { isUnchangedCatalog } from "./catalog-template.js";

type Catalog = {
    locale: string;
    path: string;
};

type TranslatedLibrary = {
    namespace: string;
    root: string;
};

type LibraryCatalogs = TranslatedLibrary & {
    catalogs: Catalog[];
    domain: string;
};

type CatalogSource = {
    catalog: Catalog;
    domain: string;
};

type CatalogProject = {
    catalogs: Catalog[];
    domain: string;
    libraries: LibraryCatalogs[];
    linguasPath: string;
    locales: string[];
    packages: string[];
    poDir: string;
    root: string;
    sourceDirs: string[];
    template: string;
};

type CatalogTemplates = { template: string; initialization: string };

type PreparedCatalog = {
    content: Buffer;
    isChanged: boolean;
    output: string;
    source: Buffer | null;
    target: string;
};

type WrittenCatalog = {
    content: Buffer;
    path: string;
    source: Buffer | null;
};

const PO_DIRNAME = "po";
const LOCALE_DIRNAME = "locale";
const LINGUAS_FILENAME = "LINGUAS";
const DEFAULT_NAMESPACE = "translation";
const LOCALE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.@+-]*$/;
const DOMAIN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MODE_MASK = 0o7777;
const PLURAL_FORMS_PLACEHOLDER = "nplurals=INTEGER; plural=EXPRESSION;";
const STRICT_CHECKS = ["--check"];
const CHECKS_WITHOUT_PLURAL_RULE = ["--check-format", "--check-domain"];
const warnings: Set<string> = new Set();

const parseLocales = (linguasPath: string): string[] => {
    const source = readFileSync(linguasPath, "utf8");

    const tokens = source
        .split(/\r?\n/)
        .flatMap((line) => line.replace(/#.*/, "").trim().split(/\s+/))
        .filter((token) => token.length > 0);

    const seen: Set<string> = new Set();

    for (const token of tokens) {
        if (!LOCALE_PATTERN.test(token) || seen.has(token)) {
            throw new Error(`Invalid locale in ${linguasPath}: ${token}`);
        }

        seen.add(token);
    }

    return tokens;
};

const requireFile = (path: string): void => {
    if (!existsSync(path) || !statSync(path).isFile()) {
        throw new Error(`Missing translation catalog: ${path}`);
    }
};

const readCatalog = (path: string): Buffer | null => {
    if (!existsSync(path)) {
        return null;
    }

    requireFile(path);

    return readFileSync(path);
};

const parseCatalog = (path: string, content: Buffer): GetTextTranslations => {
    const catalog = po.parse(content);

    if (catalog.translations[""]?.[""] === undefined) {
        throw new Error(`Missing header entry in translation catalog: ${path}`);
    }

    return catalog;
};

const requiresCatalogInitialization = (project: CatalogProject): boolean =>
    project.catalogs.some((catalog) => !existsSync(catalog.path));

const hasI18nRuntime = (root: string): boolean => {
    try {
        return findPackageJSON("@gtkx/i18n", pathToFileURL(join(root, "package.json"))) !== undefined;
    } catch {
        return false;
    }
};

const catalogsIn = (poDir: string): Catalog[] => {
    const linguasPath = join(poDir, LINGUAS_FILENAME);
    requireFile(linguasPath);

    return parseLocales(linguasPath).map((locale) => ({ locale, path: join(poDir, `${locale}.po`) }));
};

const packageLabel = (directory: string): string => {
    const { name, version } = readPackageManifest(directory);

    return name === null ? directory : `${name}@${version ?? ""}`;
};

const warnOnce = (message: string): void => {
    if (!warnings.has(message)) {
        warnings.add(message);
        warn(message);
    }
};

const findTranslatedLibraries = (root: string, domain: string): TranslatedLibrary[] => {
    const owners: Map<string, string> = new Map([DEFAULT_NAMESPACE, domain].map((reserved) => [reserved, root]));

    return libraryPackages(root).flatMap((directory) => {
        const library = declaredTranslationDomain(directory);

        if (library === null) {
            return [];
        }

        if (!DOMAIN_PATTERN.test(library)) {
            throw new Error(`Invalid translation domain in ${join(directory, "package.json")}: ${library}`);
        }

        const owner = owners.get(library);

        if (owner !== undefined) {
            warnOnce(
                `${packageLabel(directory)} declares the translation domain ${library}, which ${packageLabel(owner)} ` +
                    "already uses; its catalogs are left out",
            );

            return [];
        }

        owners.set(library, directory);

        return [{ namespace: library, root: directory }];
    });
};

const libraryCatalogs = (root: string, domain: string): LibraryCatalogs[] =>
    findTranslatedLibraries(root, domain).map((library) => ({
        ...library,
        catalogs: catalogsIn(join(library.root, PO_DIRNAME)),
        domain: `${domain}.${library.namespace}`,
    }));

const resolveCatalogProject = (root: string, domain: string): CatalogProject | null => {
    const projectRoot = resolve(root);
    const poDir = join(projectRoot, PO_DIRNAME);

    if (!existsSync(poDir) || !hasI18nRuntime(projectRoot)) {
        return null;
    }

    if (!statSync(poDir).isDirectory()) {
        throw new Error(`Translation source is not a directory: ${poDir}`);
    }

    if (!DOMAIN_PATTERN.test(domain)) {
        throw new Error(`Invalid translation domain: ${domain}`);
    }

    const catalogs = catalogsIn(poDir);
    const packages = sourcePackageRoots(projectRoot);

    return {
        catalogs,
        domain,
        libraries: libraryCatalogs(projectRoot, domain),
        linguasPath: join(poDir, LINGUAS_FILENAME),
        locales: catalogs.map((catalog) => catalog.locale),
        packages,
        poDir,
        root: projectRoot,
        sourceDirs: projectSourceDirs(projectRoot, packages),
        template: join(poDir, `${domain}.pot`),
    };
};

const resolveLibraryProjects = ({ packages }: CatalogProject): CatalogProject[] =>
    packages.flatMap((directory) => {
        const domain = declaredTranslationDomain(directory);

        return domain === null ? [] : (resolveCatalogProject(directory, domain) ?? []);
    });

const namespaceDomains = (project: CatalogProject | null): Record<string, string> =>
    Object.fromEntries(project?.libraries.map(({ domain, namespace }): [string, string] => [namespace, domain]) ?? []);

const isFuzzy = ({ comments }: GetTextTranslation): boolean => /\bfuzzy\b/u.test(comments?.flag ?? "");

const hasTranslatedPlural = (translations: GetTextTranslationRecord): boolean =>
    Object.values(translations).some((context) =>
        Object.values(context).some(
            (message) =>
                message.msgid_plural !== undefined &&
                !isFuzzy(message) &&
                message.msgstr.some((value) => value.length > 0),
        ),
    );

const catalogChecks = (path: string): string[] => {
    const catalog = parseCatalog(path, readFileSync(path));

    const isAwaitingPluralRule =
        catalog.headers["Plural-Forms"] === PLURAL_FORMS_PLACEHOLDER && !hasTranslatedPlural(catalog.translations);

    return isAwaitingPluralRule ? CHECKS_WITHOUT_PLURAL_RULE : STRICT_CHECKS;
};

const compileCatalog = (catalog: Catalog, domain: string, localeDir: string): string => {
    const output = join(localeDir, catalog.locale, "LC_MESSAGES", `${domain}.mo`);
    mkdirSync(dirname(output), { recursive: true });

    runCliTool({
        tool: "msgfmt",
        args: [...catalogChecks(catalog.path), "--output-file", output, catalog.path],
        target: catalog.path,
    });

    return output;
};

const getCatalogSources = (project: CatalogProject): CatalogSource[] => {
    const sources = [project, ...project.libraries].flatMap(({ catalogs, domain }) =>
        catalogs.map((catalog) => ({ catalog, domain })),
    );

    for (const { catalog } of sources) {
        requireFile(catalog.path);
    }

    return sources;
};

const compileCatalogs = (project: CatalogProject, outputDir: string): string[] => {
    const localeDir = resolve(outputDir);

    return getCatalogSources(project).map(({ catalog, domain }) => compileCatalog(catalog, domain, localeDir));
};

const initializeCatalog = (catalog: Catalog, template: string, output: string): void => {
    runCliTool({
        tool: "msginit",
        args: [
            "--no-translator",
            "--no-wrap",
            `--locale=${catalog.locale}`,
            `--input=${template}`,
            `--output-file=${output}`,
        ],
        options: { stdio: "pipe" },
        target: catalog.path,
    });
};

const initializationTemplate = (template: string, stagingDir: string): string => {
    const catalog = po.parse(readFileSync(template));
    const output = join(stagingDir, "msginit.pot");

    writeFileSync(
        output,
        po.compile(
            { ...catalog, headers: { ...catalog.headers, "Plural-Forms": PLURAL_FORMS_PLACEHOLDER } },
            { foldLength: 0 },
        ),
    );

    return output;
};

const writeMergeSource = (catalog: Catalog, content: Buffer, initialization: string, output: string): void => {
    const existing = parseCatalog(catalog.path, content);

    if (existing.headers["Plural-Forms"] !== undefined) {
        writeFileSync(output, content);

        return;
    }

    initializeCatalog(catalog, initialization, output);
    const pluralForms = po.parse(readFileSync(output)).headers["Plural-Forms"] ?? PLURAL_FORMS_PLACEHOLDER;

    writeFileSync(
        output,
        po.compile({ ...existing, headers: { ...existing.headers, "Plural-Forms": pluralForms } }, { foldLength: 0 }),
    );
};

const mergeCatalog = (
    catalog: Catalog,
    content: Buffer,
    { template, initialization }: CatalogTemplates,
    output: string,
): void => {
    const stagingDir = dirname(output);
    const source = join(PO_DIRNAME, basename(catalog.path));
    writeMergeSource(catalog, content, initialization, join(stagingDir, source));

    runCliTool({
        tool: "msgmerge",
        args: ["--quiet", "--no-wrap", "--force-po", `--output-file=${output}`, source, template],
        options: { cwd: stagingDir },
        target: catalog.path,
    });

    chmodSync(output, statSync(catalog.path).mode & MODE_MASK);
};

const prepareCatalog = (catalog: Catalog, templates: CatalogTemplates, stagingDir: string): PreparedCatalog => {
    const output = join(stagingDir, basename(catalog.path));
    const source = readCatalog(catalog.path);

    if (source === null) {
        initializeCatalog(catalog, templates.initialization, output);
    } else {
        mergeCatalog(catalog, source, templates, output);
    }

    const content = readFileSync(output);

    return {
        content,
        isChanged: source === null || !isUnchangedCatalog(source.toString("latin1"), content.toString("latin1")),
        output,
        source,
        target: catalog.path,
    };
};

const isSavedSinceRead = ({ source, target }: PreparedCatalog): boolean => {
    const current = readCatalog(target);

    return current === null || source === null ? current !== source : !current.equals(source);
};

const replaceCatalog = (catalog: PreparedCatalog): WrittenCatalog => {
    renameSync(catalog.output, catalog.target);

    return { content: catalog.content, path: catalog.target, source: catalog.source };
};

const synchronizeCatalogs = (project: CatalogProject): WrittenCatalog[] => {
    if (project.catalogs.length === 0) {
        return [];
    }

    requireFile(project.template);
    using stagingDir = createStagingDirectory(project.root, "catalog-");
    mkdirSync(join(stagingDir.path, PO_DIRNAME));

    const templates: CatalogTemplates = {
        template: project.template,
        initialization: initializationTemplate(project.template, stagingDir.path),
    };

    const merged = project.catalogs.map((catalog) => prepareCatalog(catalog, templates, stagingDir.path));

    return merged
        .values()
        .filter((catalog) => catalog.isChanged && !isSavedSinceRead(catalog))
        .map(replaceCatalog)
        .toArray();
};

const isCatalogSource = (root: string, domain: string, path: string): boolean => {
    const projectRoot = resolve(root);
    const sourcePath = resolve(projectRoot, path);

    if (basename(sourcePath) !== LINGUAS_FILENAME && !sourcePath.endsWith(".po")) {
        return false;
    }

    return [projectRoot, ...findTranslatedLibraries(projectRoot, domain).map((library) => library.root)].some(
        (directory) => join(directory, PO_DIRNAME) === dirname(sourcePath),
    );
};

export {
    type CatalogProject,
    LOCALE_DIRNAME,
    compileCatalogs,
    getCatalogSources,
    isCatalogSource,
    namespaceDomains,
    PO_DIRNAME,
    requiresCatalogInitialization,
    resolveCatalogProject,
    resolveLibraryProjects,
    synchronizeCatalogs,
    type WrittenCatalog,
};
