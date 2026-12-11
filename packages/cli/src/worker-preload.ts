import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { lookup } from "mrmime";
import { digestFor, openWorkerSources } from "./internal/worker-sources.js";
import { fileUrlModule, URL_QUERY_RE } from "./vite-plugins/built-url.js";

type AssetModule = {
    source: string;
    contents: Buffer | null;
};

const FILE_PROTOCOL = "file:";
const RAW_QUERY_RE = /[?&]raw(?:&|$)/;
const INLINE_QUERY_RE = /[?&]inline(?:&|$)/;
const TYPESCRIPT_SIBLINGS: Record<string, string[]> = {
    ".js": [".ts", ".tsx"],
    ".jsx": [".tsx"],
    ".mjs": [".mts"],
    ".cjs": [".cts"],
};

const missingModuleUrl = (error: unknown): URL | undefined =>
    error instanceof Error &&
    "code" in error &&
    error.code === "ERR_MODULE_NOT_FOUND" &&
    "url" in error &&
    typeof error.url === "string"
        ? new URL(error.url)
        : undefined;

const typeScriptSibling = (missing: URL): URL | undefined => {
    const extension = extname(missing.pathname);
    const stem = missing.pathname.slice(0, missing.pathname.length - extension.length);

    return (TYPESCRIPT_SIBLINGS[extension] ?? [])
        .map((sibling) => new URL(stem + sibling + missing.search, missing))
        .find(existsSync);
};

const inlineValue = (path: string, contents: Buffer): string =>
    path.endsWith(".css")
        ? contents.toString("utf8")
        : `data:${lookup(path) ?? "application/octet-stream"};base64,${contents.toString("base64")}`;

const isDependency = (path: string): boolean => path.split(sep).includes("node_modules");

const assetModule = (url: string, path: string): AssetModule | undefined => {
    if (URL_QUERY_RE.test(url)) {
        return { source: fileUrlModule(path), contents: null };
    }

    if (RAW_QUERY_RE.test(url)) {
        const contents = readFileSync(path);

        return { source: `export default ${JSON.stringify(contents.toString("utf8"))};`, contents };
    }

    if (INLINE_QUERY_RE.test(url)) {
        const contents = readFileSync(path);

        return { source: `export default ${JSON.stringify(inlineValue(path, contents))};`, contents };
    }

    return undefined;
};

registerHooks({
    resolve(specifier, context, nextResolve) {
        try {
            return nextResolve(specifier, context);
        } catch (error) {
            const missing = missingModuleUrl(error);
            const sibling = missing === undefined ? undefined : typeScriptSibling(missing);

            if (sibling === undefined) {
                throw error;
            }

            return nextResolve(sibling.href, context);
        }
    },
});

if (!isMainThread) {
    const sources = openWorkerSources();

    registerHooks({
        load(url, context, nextLoad) {
            if (!url.startsWith(FILE_PROTOCOL)) {
                return nextLoad(url, context);
            }

            const path = fileURLToPath(url);
            const asset = assetModule(url, path);

            if (!isDependency(path)) {
                sources.postMessage({ path, digest: digestFor(asset?.contents ?? readFileSync(path)) });
            }

            return asset === undefined
                ? nextLoad(url, context)
                : { format: "module", source: asset.source, shortCircuit: true };
        },
    });
}
