import { errorMessage } from "@gtkx/utils";
import { createHash, randomUUID } from "node:crypto";
import {
    chmodSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { z } from "zod";
import { keepFailedProject, type SourceModule } from "../compile.js";
import { readJsonFile } from "../json.js";
import { createStagingDir } from "../staging.js";
import { compileStore } from "./compile-store.js";
import { resolvePackage } from "./resolve-store.js";

/** Where one generated store is written and how it is reached. */
type StoreOptions = {
    /** Directory the generated package is written to, replaced atomically on each run. */
    storeDir: string;
    /** Path the store is symlinked at, which is the specifier's resolution target under `node_modules`. */
    linkDir: string;
    /** Version stamped on the store's `package.json`, taken from the dependency the store is generated for. */
    version: string;
    /**
     * Packages the generated modules import, mapped to the installed directories they should load. Each is linked
     * beside the store, so the bindings import the project's copies wherever the store is placed.
     */
    dependencies?: Record<string, string>;
    /**
     * Keeps the generated TypeScript sources beside the modules emitted from them, so they can be type-checked.
     *
     * @internal
     */
    shouldKeepSources?: boolean | undefined;
} & Partial<Record<"owner", string>>;

type StoreLink = Pick<StoreOptions, "storeDir" | "linkDir" | "dependencies">;

type Manifest = {
    name: string;
    type: "module";
    version: string;
    sideEffects: boolean | string[];
    exports: Record<string, unknown>;
    peerDependencies?: Record<string, string>;
};

type ManifestInput = {
    name: string;
    version: string;
    exports: Record<string, unknown>;
    sideEffects?: boolean | string[];
    peerDependencies?: Record<string, string>;
};

type RawFile = { relativePath: string; content: string };

type WriteStoreParams = Pick<StoreOptions, "storeDir" | "linkDir" | "shouldKeepSources"> & {
    files: SourceModule[];
    manifest: Manifest;
    rawFiles?: RawFile[];
};

type PreparedStore = { dir: string; keepAt: string };

const jsxManifestSchema = z.object({ name: z.literal("@gtkx/jsx") });

const STORE_DIR_MODE = 0o755;
const FAILED_STORE_SUFFIX = ".failed";
const RETAINED_GENERATIONS = 3;
const GENERATION_PREFIX = ".generation-";
const GENERATION_STAGING_NAME = ".generation";
const GENERATION_DIGEST_LENGTH = 32;

const subpathExport = (stem: string): { types: string; import: string; require: null; default: string } => ({
    types: `./${stem}.d.ts`,
    import: `./${stem}.js`,
    require: null,
    default: `./${stem}.js`,
});

const namespaceBarrel = (directory: string): { fileName: string; source: string } => ({
    fileName: `${directory}/index.ts`,
    source: `export * from "./${directory}.js";\n`,
});

const buildManifest = (input: ManifestInput): Manifest => {
    const manifest: Manifest = {
        name: input.name,
        type: "module",
        version: input.version,
        sideEffects: input.sideEffects ?? true,
        exports: { "./package.json": "./package.json", ...input.exports },
    };

    if (input.peerDependencies) {
        manifest.peerDependencies = input.peerDependencies;
    }

    return manifest;
};

const prepareStore = (params: WriteStoreParams): PreparedStore => {
    const tmp = createTempStore(params.storeDir);
    const keepAt = `${params.storeDir}${FAILED_STORE_SUFFIX}`;

    try {
        buildTempStore(tmp, params);
    } catch (error) {
        throw keepFailedProject({ projectDir: tmp, keepAt, error });
    }

    return { dir: tmp, keepAt };
};

const buildTempStore = (tmp: string, params: WriteStoreParams): void => {
    writePackageJson(tmp, params.manifest);

    for (const file of params.files) {
        writeSourceFile(tmp, file.fileName, file.source);
    }

    compileStore({
        storeDir: tmp,
        files: params.files,
        packageName: params.manifest.name,
        shouldKeepSources: params.shouldKeepSources === true,
    });
    const rawFiles = params.rawFiles ?? [];

    for (const raw of rawFiles) {
        writeFileSync(join(tmp, raw.relativePath), raw.content);
    }
};

const writeSourceFile = (storeDir: string, fileName: string, source: string): void => {
    const filePath = join(storeDir, fileName);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, source);
};

const symlinkRelative = (linkPath: string, realTarget: string): void => {
    mkdirSync(dirname(linkPath), { recursive: true });
    const temporary = join(dirname(linkPath), `.${basename(linkPath)}.link-${String(process.pid)}-${randomUUID()}`);
    symlinkSync(relative(dirname(linkPath), realTarget), temporary, "dir");

    try {
        renameSync(temporary, linkPath);
    } catch (error) {
        rmSync(temporary, { force: true });
        throw error;
    }
};

const writePackageJson = (storeDir: string, manifest: Manifest): void => {
    writeFileSync(join(storeDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
};

const realpathOrNull = (path: string): string | null => {
    try {
        return realpathSync(path);
    } catch {
        return null;
    }
};

const storeRoot = (gi: StoreLink, jsx?: StoreLink): string => {
    const root = realpathSync(dirname(gi.storeDir));

    if (jsx !== undefined && realpathSync(dirname(jsx.storeDir)) !== root) {
        throw new Error("The generated @gtkx/gi and @gtkx/jsx stores must share one directory");
    }

    return join(root, `.${basename(gi.storeDir)}-store`);
};

const hasStoreLayout = (gi: StoreLink, jsx?: StoreLink): boolean => {
    const root = storeRoot(gi, jsx);
    const current = realpathOrNull(join(root, "current"));

    return (
        current !== null &&
        dirname(current) === root &&
        basename(current).startsWith(GENERATION_PREFIX) &&
        realpathOrNull(gi.storeDir) === join(current, "gi") &&
        existsSync(join(current, "gi", "package.json")) &&
        (jsx === undefined
            ? !existsSync(join(current, "jsx"))
            : realpathOrNull(jsx.storeDir) === join(current, "jsx") && existsSync(join(current, "jsx", "package.json")))
    );
};

const materializeStore = (destination: string, link: StoreLink, prepared: PreparedStore | undefined): void => {
    if (prepared === undefined) {
        cpSync(realpathSync(link.storeDir), destination, { recursive: true });
    } else {
        renameSync(prepared.dir, destination);
    }
};

const replaceStoreLink = (linkPath: string, target: string): void => {
    if (lstatSync(linkPath, { throwIfNoEntry: false })?.isDirectory()) {
        rmSync(linkPath, { recursive: true });
    }

    symlinkRelative(linkPath, target);
};

const compareCodeUnits = (left: string, right: string): number => {
    if (left === right) {
        return 0;
    }

    return left < right ? -1 : 1;
};

const listGenerationEntries = (directory: string): { path: string; isLink: boolean }[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);

        if (entry.isDirectory()) {
            return listGenerationEntries(path);
        }

        return entry.isSymbolicLink() || entry.isFile() ? [{ path, isLink: entry.isSymbolicLink() }] : [];
    });

const digestGeneration = (generation: string): string => {
    const hash = createHash("sha256");
    const entries = listGenerationEntries(generation).toSorted((left, right) =>
        compareCodeUnits(left.path, right.path),
    );

    for (const { path, isLink } of entries) {
        const name = relative(generation, path);

        if (isLink) {
            hash.update(`link\0${name}\0${readlinkSync(path)}\0`);
        } else {
            const content = readFileSync(path);
            hash.update(`file\0${name}\0${String(content.length)}\0`);
            hash.update(content);
        }
    }

    return hash.digest("hex").slice(0, GENERATION_DIGEST_LENGTH);
};

/**
 * Moves a staged generation to the directory named after its contents and returns that directory, so identical
 * bindings are always published at the same path. A generation already there with those contents is kept and
 * marked as the most recent one, which keeps the generations retained for running processes in publication order.
 */
const adoptGeneration = (root: string, staged: string): string => {
    const digest = digestGeneration(staged);
    const generation = join(root, `${GENERATION_PREFIX}${digest}`);

    if (existsSync(generation) && digestGeneration(generation) === digest) {
        const now = new Date();
        rmSync(staged, { recursive: true });
        utimesSync(generation, now, now);

        return generation;
    }

    rmSync(generation, { recursive: true, force: true });
    renameSync(staged, generation);

    return generation;
};

const writeFileIfChanged = (path: string, content: string): void => {
    if (existsSync(path) && readFileSync(path, "utf8") === content) {
        return;
    }

    const temporary = join(dirname(path), `.${basename(path)}.${String(process.pid)}-${randomUUID()}`);
    writeFileSync(temporary, content);
    renameSync(temporary, path);
};

const reclaimStoreArtifacts = (gi: StoreLink): void => {
    const root = storeRoot(gi);
    const current = realpathOrNull(join(root, "current"));

    if (current === null || !basename(current).startsWith(GENERATION_PREFIX)) {
        return;
    }

    const entries = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    const previous = entries
        .filter((entry) => entry.name.startsWith(GENERATION_PREFIX) && join(root, entry.name) !== current)
        .map((entry) => ({ path: join(root, entry.name), modifiedAt: statSync(join(root, entry.name)).mtimeMs }))
        .toSorted((left, right) => right.modifiedAt - left.modifiedAt);
    for (const entry of previous.slice(RETAINED_GENERATIONS - 1)) {
        rmSync(entry.path, { recursive: true, force: true });
    }
};

/**
 * Links a JSX store to the GI store of its generation, so the JSX bindings import the GI bindings they were generated
 * with rather than whichever generation is current. npm deletes this link when it prunes the project's link to the
 * JSX store, so it is restored with the other store links.
 */
const pinGiStore = (jsxStoreDir: string): void => {
    const jsx = realpathOrNull(jsxStoreDir);

    if (jsx === null) {
        return;
    }

    const gi = join(dirname(jsx), "gi");
    const pin = join(jsx, "node_modules", "@gtkx", "gi");

    if (realpathOrNull(pin) !== gi) {
        replaceStoreLink(pin, gi);
    }
};

const publishStores = (input: {
    gi: PreparedStore | undefined;
    giLink: StoreOptions;
    jsx?: PreparedStore | undefined;
    jsxLink?: StoreOptions | undefined;
}): void => {
    const { giLink, jsxLink } = input;
    const root = storeRoot(giLink, jsxLink);
    const current = join(root, "current");
    const legacyJsx = basename(giLink.storeDir) === "gi" ? join(dirname(root), "jsx") : undefined;
    const obsoleteJsx =
        jsxLink === undefined && legacyJsx !== undefined
            ? [legacyJsx, join(dirname(giLink.linkDir), "jsx")].filter(
                  (path) =>
                      path !== giLink.storeDir &&
                      path !== giLink.linkDir &&
                      jsxManifestSchema.safeParse(readJsonFile(join(path, "package.json"))).success,
              )
            : [];

    const staged = createTempStore(join(root, GENERATION_STAGING_NAME));

    try {
        materializeStore(join(staged, "gi"), giLink, input.gi);

        if (jsxLink !== undefined) {
            materializeStore(join(staged, "jsx"), jsxLink, input.jsx);
            pinGiStore(join(staged, "jsx"));
        }

        const generation = adoptGeneration(root, staged);

        for (const [name, link] of [
            ["gi", giLink],
            ["jsx", jsxLink],
        ] as const) {
            if (link !== undefined) {
                replaceStoreLink(link.storeDir, join(current, name));
                replaceStoreLink(link.linkDir, link.storeDir);
            }
        }

        symlinkRelative(current, generation);
    } catch (error) {
        rmSync(staged, { recursive: true, force: true });
        throw error;
    }

    for (const path of obsoleteJsx) {
        rmSync(path, { recursive: true, force: true });
    }

    for (const prepared of [input.gi, input.jsx]) {
        if (prepared !== undefined) {
            rmSync(prepared.keepAt, { recursive: true, force: true });
        }
    }

    reclaimStoreArtifacts(giLink);
};

const discardPreparedStore = (prepared: PreparedStore | undefined): void => {
    if (prepared !== undefined) {
        rmSync(prepared.dir, { recursive: true, force: true });
    }
};

const isStoreLinked = (link: StoreLink): boolean => {
    try {
        return realpathSync(link.linkDir) === realpathSync(link.storeDir);
    } catch {
        return false;
    }
};

/**
 * Links beside the store the packages its bindings import that Node would not resolve to the same directories from
 * the store's location, and removes the links it does not need: npm without a lockfile deletes the packages such
 * links lead to.
 */
const linkStoreDependencies = (link: StoreLink): void => {
    const nodeModules = dirname(realpathSync(dirname(link.storeDir)));

    for (const [name, directory] of Object.entries(link.dependencies ?? {})) {
        const path = join(dirname(link.storeDir), "node_modules", name);

        if (resolvePackage(dirname(nodeModules), name)?.directory === directory) {
            rmSync(path, { force: true });
        } else if (realpathOrNull(path) !== directory) {
            symlinkRelative(path, directory);
        }
    }
};

const ensureStoreLink = (link: StoreLink): void => {
    if (!existsSync(join(link.storeDir, "package.json"))) {
        return;
    }

    linkStoreDependencies(link);

    if (!isStoreLinked(link)) {
        symlinkRelative(link.linkDir, link.storeDir);
    }
};

const storeWriteMessage = (storeDir: string, error: unknown): string =>
    `Cannot write the generated store to ${storeDir}: ${errorMessage(error)}. ` +
    "Codegen writes the store into the node_modules the @gtkx packages resolve from, " +
    `so ${dirname(storeDir)} has to be writable.`;

const createTempStore = (storeDir: string): string => {
    try {
        const tmp = createStagingDir(storeDir);
        chmodSync(tmp, STORE_DIR_MODE);

        return tmp;
    } catch (error) {
        throw new Error(storeWriteMessage(storeDir, error), { cause: error });
    }
};

export {
    subpathExport,
    buildManifest,
    discardPreparedStore,
    ensureStoreLink,
    namespaceBarrel,
    pinGiStore,
    prepareStore,
    hasStoreLayout,
    linkStoreDependencies,
    publishStores,
    realpathOrNull,
    reclaimStoreArtifacts,
    symlinkRelative,
    writeFileIfChanged,
    type PreparedStore,
    type StoreOptions,
    type RawFile,
};
