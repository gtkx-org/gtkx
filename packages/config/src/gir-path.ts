import { dataDirs, formatChildProcessError, resolveExecutable } from "@gtkx/utils";
import { execFileSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const GIR_DIRECTORY = "gir-1.0";
const SYSTEM_GIR_PATH = `/usr/share/${GIR_DIRECTORY}`;
const SYSTEM_TYPELIB_PATHS = ["/usr/lib64/girepository-1.0", "/usr/lib/girepository-1.0"];

const searchPath = (value: string | undefined): string[] => (value ?? "").split(":").filter((path) => path.length > 0);

const resolveGirDirs = (configGirPath: string[] | undefined, root: string, shouldUseGlitter: boolean): string[] => {
    const paths: string[] = [];

    if (configGirPath) {
        paths.push(...configGirPath.map((path) => resolve(root, path)));
    }

    paths.push(...searchPath(process.env.GTKX_GIR_PATH), ...searchPath(process.env.GI_GIR_PATH));

    const systemPaths = [
        ...dataDirs().map((dir) => join(dir, GIR_DIRECTORY)),
        SYSTEM_GIR_PATH,
        ...queryPkgConfigGirDirs(shouldUseGlitter),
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

const queryPkgConfigVariable = (pkgConfig: string, variable: string, shouldUseGlitter: boolean): string | undefined => {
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

        if (code === "ENOENT" || (isPackageUnknown && shouldUseGlitter)) {
            return;
        }

        throw pkgConfigError(variable, error);
    }
};

const queryPkgConfigGirDirs = (shouldUseGlitter: boolean): string[] => {
    const pkgConfig = resolvePkgConfig();

    if (pkgConfig === undefined) {
        return [];
    }

    const girDir = queryPkgConfigVariable(pkgConfig, "girdir", shouldUseGlitter);
    const libDir = queryPkgConfigVariable(pkgConfig, "libdir", shouldUseGlitter);

    return [girDir, libDir === undefined ? undefined : join(libDir, GIR_DIRECTORY)].filter(
        (path): path is string => path !== undefined,
    );
};

const resolveTypelibPath = (shouldUseGlitter: boolean): string[] => {
    const envPath = searchPath(process.env.GI_TYPELIB_PATH);
    const pkgConfig = resolvePkgConfig();

    const typelibDir =
        pkgConfig === undefined ? undefined : queryPkgConfigVariable(pkgConfig, "typelibdir", shouldUseGlitter);

    return [...new Set([...envPath, ...(typelibDir === undefined ? [] : [typelibDir]), ...SYSTEM_TYPELIB_PATHS])];
};

export { GIR_DIRECTORY, resolveGirDirs, resolveTypelibPath };
