import { cacheRoot } from "@gtkx/utils";
import { randomUUID } from "node:crypto";
import { readdirSync, renameSync, rmSync } from "node:fs";
import { enableCompileCache } from "node:module";
import { join } from "node:path";

const MAX_ENTRIES = 10_000;

const compileCacheRoot = (): string => join(cacheRoot(), "compile-cache");

const findCompileCaches = (): string[] => {
    const dir = compileCacheRoot();

    try {
        return readdirSync(dir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => join(dir, entry.name));
    } catch {
        return [];
    }
};

const countEntries = (cache: string): number => {
    try {
        return readdirSync(cache).length;
    } catch {
        return 0;
    }
};

const reapCompileCaches = (candidates: string[]): string[] => {
    const removed: string[] = [];

    for (const candidate of candidates) {
        const renamed = `${candidate}-${randomUUID()}`;

        try {
            renameSync(candidate, renamed);
            rmSync(renamed, { recursive: true, force: true });
            removed.push(candidate);
        } catch {
            continue;
        }
    }

    return removed;
};

const enableToolchainCompileCache = (): void => {
    const caches = findCompileCaches();
    const entries = caches.reduce((total, cache) => total + countEntries(cache), 0);

    if (entries > MAX_ENTRIES) {
        reapCompileCaches(caches);
    }

    enableCompileCache(compileCacheRoot());
};

export { enableToolchainCompileCache, findCompileCaches, reapCompileCaches };
