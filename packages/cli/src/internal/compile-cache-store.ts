import { cacheRoot } from "@gtkx/utils";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { COMPILE_CACHE_SEGMENT } from "./compile-cache.js";

const findCompileCaches = (): string[] => {
    const dir = join(cacheRoot(), COMPILE_CACHE_SEGMENT);

    try {
        return readdirSync(dir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => join(dir, entry.name));
    } catch {
        return [];
    }
};

const reapCompileCaches = (candidates: string[]): string[] => {
    const removed: string[] = [];

    for (const candidate of candidates) {
        try {
            rmSync(candidate, { recursive: true, force: true });
            removed.push(candidate);
        } catch {
            continue;
        }
    }

    return removed;
};

export { findCompileCaches, reapCompileCaches };
