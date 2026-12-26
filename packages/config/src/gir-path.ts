import { dataDirs, formatChildProcessError, resolveExecutable } from "@gtkx/utils";
import { execFileSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FutureOptions } from "./config.ts";

/** The name of the directories that libraries install their GIR files in. */
const GIR_DIRECTORY = "gir-1.0";
const SYSTEM_GIR_PATH = `/usr/share/${GIR_DIRECTORY}`;
const SYSTEM_TYPELIB_PATHS = ["/usr/lib64/girepository-1.0", "/usr/lib/girepository-1.0"];

const searchPath = (value: string | undefined): string[] => (value ?? "").split(":").filter((path) => path.length > 0);

/**
 * The directories that `resolveGirPath` of `@gtkx/codegen` documents. With `future.v3UseGlitter` on, those that
 * pkg-config reports are left out when GObject Introspection's development files are not installed.
 *
 * @throws If pkg-config is installed but fails while being queried.
 */
const resolveGirDirs = (
    configGirPath: string[] | undefined,
    root: string,
    future: FutureOptions | undefined,
): string[] => {
    const paths: string[] = [];

    if (configGirPath) {
        paths.push(...configGirPath.map((path) => resolve(root, path)));
    }

    paths.push(...searchPath(process.env.GTKX_GIR_PATH), ...searchPath(process.env.GI_GIR_PATH));

    const systemPaths = [
        ...dataDirs().map((dir) => join(dir, GIR_DIRECTORY)),
        SYSTEM_GIR_PATH,
        ...queryPkgConfigGirDirs(future),
    ];
    paths.push(...systemPaths.filter(existsSync));

    return [...new Set(paths)];
};

const pkgConfigError = (variable: string, error: unknown): Error => {
    const details = formatChildProcessError(error);
    const suffix = details ? `:\n${details}` : "";

    return new Error(`pkg-config failed querying gobject-introspection-1.0 ${variable}${suffix}`, { cause: error });
};

const resolvePkgConfig = (): string | undefined => {
    try {
        return resolveExecutable("pkg-config");
    } catch {
        return undefined;
    }
};

const queryPkgConfigVariable = (
    pkgConfig: string,
    variable: string,
    future: FutureOptions | undefined,
): string | undefined => {
    try {
        const output = execFileSync(pkgConfig, [`--variable=${variable}`, "gobject-introspection-1.0"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
        });

        const trimmed = output.trim();

        return trimmed.length > 0 ? trimmed : undefined;
    } catch (error) {
        const { code, status } = error as NodeJS.ErrnoException & Partial<SpawnSyncReturns<string>>;
        const isPackageUnknown = typeof status === "number";

        if (code === "ENOENT" || (isPackageUnknown && future?.v3UseGlitter === true)) {
            return;
        }

        throw pkgConfigError(variable, error);
    }
};

const queryPkgConfigGirDirs = (future: FutureOptions | undefined): string[] => {
    const pkgConfig = resolvePkgConfig();

    if (pkgConfig === undefined) {
        return [];
    }

    const girDir = queryPkgConfigVariable(pkgConfig, "girdir", future);
    const libDir = queryPkgConfigVariable(pkgConfig, "libdir", future);

    return [girDir, libDir === undefined ? undefined : join(libDir, GIR_DIRECTORY)].filter(
        (path): path is string => path !== undefined,
    );
};

/**
 * The system directories to search for typelibs, in precedence order: `GI_TYPELIB_PATH`, which GObject Introspection
 * searches first, then the typelibdir pkg-config reports for gobject-introspection-1.0, then
 * `/usr/lib64/girepository-1.0` and `/usr/lib/girepository-1.0`. Duplicates are dropped. With `future.v3UseGlitter` on,
 * the typelibdir is left out when GObject Introspection's development files are not installed.
 *
 * @throws If pkg-config is installed but fails while being queried.
 */
const resolveTypelibPath = (future: FutureOptions | undefined): string[] => {
    const envPath = searchPath(process.env.GI_TYPELIB_PATH);
    const pkgConfig = resolvePkgConfig();
    const typelibDir = pkgConfig === undefined ? undefined : queryPkgConfigVariable(pkgConfig, "typelibdir", future);

    return [...new Set([...envPath, ...(typelibDir === undefined ? [] : [typelibDir]), ...SYSTEM_TYPELIB_PATHS])];
};

export { GIR_DIRECTORY, resolveGirDirs, resolveTypelibPath };
