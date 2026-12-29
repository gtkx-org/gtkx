import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { WrittenCatalog } from "../i18n/catalogs.js";

type LoadedCatalogs = {
    record: (paths: string[]) => void;
    recordMerges: (catalogs: WrittenCatalog[]) => void;
    isCurrent: (path: string) => boolean;
};

const hasContent = (path: string, content: Buffer): boolean => {
    try {
        return readFileSync(path).equals(content);
    } catch {
        return false;
    }
};

const createLoadedCatalogs = (): LoadedCatalogs => {
    const contents: Map<string, Buffer> = new Map();

    return {
        record: (paths) => {
            for (const path of paths) {
                contents.set(resolve(path), readFileSync(path));
            }
        },
        recordMerges: (catalogs) => {
            for (const { content, path, source } of catalogs) {
                if (source !== null && contents.get(resolve(path))?.equals(source)) {
                    contents.set(resolve(path), content);
                }
            }
        },
        isCurrent: (path) => {
            const content = contents.get(resolve(path));

            return content !== undefined && hasContent(path, content);
        },
    };
};

export { createLoadedCatalogs, type LoadedCatalogs };
