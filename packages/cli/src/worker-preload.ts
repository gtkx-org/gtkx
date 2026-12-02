import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { lookup } from "mrmime";
import { digestOf, openWorkerSources } from "./internal/worker-sources.js";
import { fileUrlModule, URL_QUERY_RE } from "./vite-plugins/built-url.js";

type AssetModule = {
    source: string;
    contents: Buffer | null;
};

const FILE_PROTOCOL = "file:";
const RAW_QUERY_RE = /[?&]raw(?:&|$)/;
const INLINE_QUERY_RE = /[?&]inline(?:&|$)/;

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
                sources.postMessage({ path, digest: digestOf(asset?.contents ?? readFileSync(path)) });
            }

            return asset === undefined
                ? nextLoad(url, context)
                : { format: "module", source: asset.source, shortCircuit: true };
        },
    });
}
