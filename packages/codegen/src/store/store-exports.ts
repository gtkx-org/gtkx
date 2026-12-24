import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readJsonFile } from "../json.js";

type ExportTarget = string | null | { [condition: string]: ExportTarget };
type StoreManifest = { exports?: Record<string, ExportTarget> };

const targetFiles = (target: ExportTarget): string[] =>
    target === null ? [] : typeof target === "string" ? [target] : Object.values(target).flatMap(targetFiles);

const indexExtension = (target: string): string | undefined => {
    if (target.endsWith("/index.d.ts")) {
        return ".d.ts";
    }

    return target.endsWith("/index.js") ? ".js" : undefined;
};

const implementationFile = (target: string): string | undefined => {
    const extension = indexExtension(target);

    if (extension === undefined) {
        return undefined;
    }

    const directory = dirname(target);

    return join(directory, `${basename(directory)}${extension}`);
};

/** Whether the store at `storeDir` holds a generated package with every file its manifest exports. */
const hasExportedFiles = (storeDir: string): boolean => {
    const manifest = readJsonFile(join(storeDir, "package.json")) as StoreManifest | undefined;
    const files = Object.values(manifest?.exports ?? {})
        .flatMap(targetFiles)
        .flatMap((target) => [target, implementationFile(target) ?? target]);

    return files.length > 0 && files.every((file) => existsSync(join(storeDir, file)));
};

export { hasExportedFiles };
