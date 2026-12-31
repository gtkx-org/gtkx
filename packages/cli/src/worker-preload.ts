import { BINDINGS_FUTURE_RE, errorCode } from "@gtkx/utils";
import { lookup } from "mrmime";
import { constants, existsSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { registerHooks } from "node:module";
import { extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { ENV_MODULE, readWorkerEnv, renderEnvModule, withProcessEnv } from "./internal/worker-env.js";
import { workerConfigPath, type WorkerSource, workerSourcesPath } from "./internal/worker-files.js";
import { importProxyHooks, prepareModule } from "./internal/worker-imports.js";
import { isJsxFile, loadJsxFile } from "./internal/worker-jsx.js";
import { fileUrlModule, URL_QUERY_RE } from "./vite-plugins/built-url.js";
import { stripQuery } from "./vite-plugins/strip-query.js";

const CHILD_PARAMETER = "child";
const CONFIG_MODULE = "virtual:gtkx-config";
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

const isAssetRequest = (specifier: string): boolean =>
    [URL_QUERY_RE, RAW_QUERY_RE, INLINE_QUERY_RE].some((query) => query.test(specifier));

const isDependency = (path: string): boolean => path.split(sep).includes("node_modules");

const assetModule = (url: string, path: string): string | undefined => {
    if (URL_QUERY_RE.test(url)) {
        return fileUrlModule(path);
    }

    if (RAW_QUERY_RE.test(url)) {
        return `export default ${JSON.stringify(readFileSync(path, "utf8"))};`;
    }

    if (INLINE_QUERY_RE.test(url)) {
        return `export default ${JSON.stringify(inlineValue(path, readFileSync(path)))};`;
    }

    return undefined;
};

const markForkedChildren = (preloadUrl: URL): void => {
    const childUrl = new URL(preloadUrl);
    childUrl.searchParams.set(CHILD_PARAMETER, "");
    process.execArgv = process.execArgv.map((argument) => (argument === preloadUrl.href ? childUrl.href : argument));
};

const openExisting = (path: string): number | undefined => {
    try {
        return openSync(path, constants.O_WRONLY | constants.O_APPEND);
    } catch (error) {
        if (errorCode(error) === "ENOENT") {
            return undefined;
        }

        throw error;
    }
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

const preloadUrl = new URL(import.meta.url);
const workerDir = fileURLToPath(preloadUrl.hash.slice(1));

registerHooks({
    load: (url, context, nextLoad) =>
        BINDINGS_FUTURE_RE.test(url)
            ? { format: "module", source: readFileSync(workerConfigPath(workerDir)), shortCircuit: true }
            : nextLoad(url, context),
});

markForkedChildren(preloadUrl);

if (!isMainThread || preloadUrl.searchParams.has(CHILD_PARAMETER)) {
    const sources = openExisting(workerSourcesPath(workerDir));

    registerHooks({
        resolve(specifier, context, nextResolve) {
            if (specifier === CONFIG_MODULE || specifier === ENV_MODULE) {
                return { url: specifier, shortCircuit: true };
            }

            if (!isAssetRequest(specifier)) {
                return nextResolve(specifier, context);
            }

            const file = stripQuery(specifier);
            const resolved = nextResolve(file, context);

            return { ...resolved, url: resolved.url + specifier.slice(file.length) };
        },
        load(url, context, nextLoad) {
            if (url === CONFIG_MODULE) {
                return { format: "module", source: readFileSync(workerConfigPath(workerDir)), shortCircuit: true };
            }

            if (url === ENV_MODULE) {
                const env = readWorkerEnv(workerDir);
                const source = renderEnvModule(sources === undefined ? withProcessEnv(env) : env);

                return { format: "module", source, shortCircuit: true };
            }

            if (!url.startsWith(FILE_PROTOCOL)) {
                return nextLoad(url, context);
            }

            const path = fileURLToPath(url);
            const isProjectFile = !isDependency(path);

            if (sources !== undefined && isProjectFile) {
                const loaded: WorkerSource = { path, modifiedAt: statSync(path).mtimeMs };
                writeSync(sources, `${JSON.stringify(loaded)}\n`);
            }

            const source = assetModule(url, path);

            if (source !== undefined) {
                return { format: "module", source, shortCircuit: true };
            }

            if (!isProjectFile) {
                return nextLoad(url, context);
            }

            return prepareModule(url, isJsxFile(path) ? loadJsxFile(path) : nextLoad(url, context));
        },
    });

    registerHooks(importProxyHooks);
}
