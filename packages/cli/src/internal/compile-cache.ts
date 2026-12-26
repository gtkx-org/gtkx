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

/**
 * Removes compile caches that running processes may still write to. Each is renamed first, because removing a directory
 * fails when it gains a file meanwhile.
 */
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

/**
 * Turns on Node.js's compile cache in the directory that all projects share. Node.js names an entry after the path of
 * its module and never removes one, so the cache starts over once it holds more than {@link MAX_ENTRIES}.
 */
const enableToolchainCompileCache = (): void => {
    const caches = findCompileCaches();
    const entries = caches.reduce((total, cache) => total + countEntries(cache), 0);

    if (entries > MAX_ENTRIES) {
        reapCompileCaches(caches);
    }

    enableCompileCache(compileCacheRoot());
};

export { enableToolchainCompileCache, findCompileCaches, reapCompileCaches };
