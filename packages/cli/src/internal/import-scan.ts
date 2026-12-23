import { isRecord } from "@gtkx/utils";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import packageManifest from "../../package.json" with { type: "json" };
import { moduleHash } from "./module-hash.js";
import {
    discoverSourceFiles,
    importSourcesIn,
    isSourceFileIn,
    projectSourceDirs,
    readSource,
    sortSourceImports,
    type SourceImport,
} from "./source-imports.js";
import { isStagingOwnerRunning, STAGING_SUFFIX, writeAtomically } from "./staging-file.js";

type ScanCache = z.infer<typeof cacheSchema>;

type DirScan = {
    index: Map<string, string[]>;
    unparsed: Set<string>;
};

/** The imports of a project's modules, kept current one file at a time. */
type ImportScan = {
    getImports: () => SourceImport[];
    /** Lists the modules that do not parse, whose imports are those they last had. */
    getUnparsed: () => string[];
    /** Reads the file at `path` again after it was added, changed or removed, and returns whether its imports changed. */
    update: (path: string) => boolean;
    /** Saves the imports for the next scan of the project. */
    save: () => void;
};

const CACHE_FILE = ["node_modules", ".gtkx", "import-scan.json"];
const PARSER_MANIFEST = "vite/package.json";
const UNKNOWN_PARSER = "unknown";
const SCANNER_MODULES = ["./source-imports.js", "./import-scan.js"];
const identity: { value: string | undefined } = { value: undefined };
const cacheSchema = z.object({
    version: z.string(),
    dirs: z.record(z.string(), z.record(z.string(), z.array(z.string()).catch([])).catch({})),
});

const scanCachePath = (root: string): string => join(root, ...CACHE_FILE);

const readJson = (path: string | URL): unknown => {
    try {
        return JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch {
        return undefined;
    }
};

const parserVersion = (): string => {
    const manifest = readJson(new URL(import.meta.resolve(PARSER_MANIFEST)));

    return isRecord(manifest) && typeof manifest.version === "string" ? manifest.version : UNKNOWN_PARSER;
};

const scannerHash = (): string =>
    SCANNER_MODULES.map((name) => moduleHash(new URL(import.meta.resolve(name)))).join("-");

const cacheVersion = (): string =>
    (identity.value ??= `${packageManifest.version}+${parserVersion()}+${scannerHash()}`);

const readCache = (path: string): ScanCache => {
    const parsed = cacheSchema.safeParse(readJson(path));

    if (!parsed.success || parsed.data.version !== cacheVersion()) {
        return { version: cacheVersion(), dirs: {} };
    }

    return {
        version: parsed.data.version,
        dirs: Object.fromEntries(Object.entries(parsed.data.dirs).filter(([dir]) => existsSync(dir))),
    };
};

const pruneStaging = (path: string): void => {
    const dir = dirname(path);
    const prefix = `${basename(path)}.`;

    let names: string[];

    try {
        names = readdirSync(dir);
    } catch {
        return;
    }

    for (const name of names) {
        if (name.startsWith(prefix) && name.endsWith(STAGING_SUFFIX) && !isStagingOwnerRunning(name)) {
            rmSync(join(dir, name), { force: true });
        }
    }
};

const writeCache = (path: string, cache: ScanCache): void => {
    try {
        mkdirSync(dirname(path), { recursive: true });
    } catch {
        return;
    }

    pruneStaging(path);
    writeAtomically(path, JSON.stringify(cache));
};

const scanFile = ({ index, unparsed }: DirScan, path: string, previous: string[] | undefined): void => {
    const code = readSource(path);
    const sources = code === null ? null : importSourcesIn(path, code);
    const retained = sources ?? previous;

    if (retained !== undefined) {
        index.set(path, retained);
    }

    if (sources === null) {
        unparsed.add(path);
    } else {
        unparsed.delete(path);
    }
};

const scanSourceDir = (dir: string, previous: Record<string, string[]> = {}): DirScan => {
    const scan: DirScan = { index: new Map(), unparsed: new Set() };

    for (const path of discoverSourceFiles(dir)) {
        scanFile(scan, path, previous[path]);
    }

    return scan;
};

const didUpdateSourceDir = (dir: string, scan: DirScan, path: string): boolean => {
    if (!isSourceFileIn(dir, path)) {
        return false;
    }

    const previous = scan.index.get(path);

    if (existsSync(path)) {
        scanFile(scan, path, previous);
    } else {
        scan.index.delete(path);
        scan.unparsed.delete(path);
    }

    return JSON.stringify(scan.index.get(path)) !== JSON.stringify(previous);
};

const saveScans = (root: string, scans: ReadonlyMap<string, DirScan>): void => {
    const path = scanCachePath(root);
    const cache = readCache(path);
    const dirs = { ...cache.dirs };

    for (const [dir, { index }] of scans) {
        dirs[dir] = Object.fromEntries(index);
    }

    if (JSON.stringify(dirs) !== JSON.stringify(cache.dirs)) {
        writeCache(path, { ...cache, dirs });
    }
};

const toSourceImports = (scans: ReadonlyMap<string, DirScan>): SourceImport[] => {
    const index = new Map(scans.values().flatMap((scan) => scan.index));

    return sortSourceImports(
        [...index].flatMap(([importer, sources]) => sources.map((source) => ({ importer, source }))),
    );
};

/**
 * Reads the imports of every module in `dirs`, by default the source directories of the project at `root`, and saves
 * them, so that a module that no longer parses in a later scan still counts with the imports it last had.
 */
const scanProjectImports = (root: string, dirs: readonly string[] = projectSourceDirs(root)): ImportScan => {
    const cache = readCache(scanCachePath(root));
    const scans = new Map(dirs.map((dir) => [dir, scanSourceDir(dir, cache.dirs[dir])]));
    saveScans(root, scans);

    return {
        getImports: () => toSourceImports(scans),
        getUnparsed: () => [...new Set(scans.values().flatMap(({ unparsed }) => unparsed))],
        update: (path) => [...scans].filter(([dir, scan]) => didUpdateSourceDir(dir, scan, path)).length > 0,
        save: () => {
            saveScans(root, scans);
        },
    };
};

export { type ImportScan, scanProjectImports };
