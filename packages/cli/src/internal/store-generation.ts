import { type ResolvedStore, resolveStore } from "@gtkx/codegen";
import { existsSync, realpathSync } from "node:fs";

const resolveStoreOrNull = (projectRoot: string): ResolvedStore | null => {
    try {
        return resolveStore(projectRoot);
    } catch {
        return null;
    }
};

const storeLinkDirs = (projectRoot: string): string[] => {
    const store = resolveStoreOrNull(projectRoot);

    if (store === null) {
        return [];
    }

    return store.jsx === null ? [store.gi.linkDir] : [store.gi.linkDir, store.jsx.linkDir];
};

const storeGeneration = (linkDirs: string[]): string =>
    linkDirs.map((linkDir) => (existsSync(linkDir) ? realpathSync(linkDir) : "")).join("\n");

export { storeGeneration, storeLinkDirs };
