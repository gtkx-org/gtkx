import { errorMessage, isPathInside, isRecord, warn } from "@gtkx/utils";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parse } from "yaml";
import type { DeploySettings } from "../types.js";
import { optional } from "../nfpm/optional.js";
import { copyTree } from "../payload/copy-tree.js";
import { isSourceMode } from "./flatpak-manifest.js";

type PlaceFile = (file: string) => string;

const MODULES_DIR = "modules";
const FLOAT_TAG = "tag:yaml.org,2002:float";

const readIncluded = (file: string): unknown => {
    const contents = readFileSync(file, "utf8");

    try {
        return parse(contents, {
            uniqueKeys: false,
            customTags: (tags) => tags.filter((tag) => typeof tag === "string" || tag.tag !== FLOAT_TAG),
        });
    } catch (error) {
        throw new Error(`Cannot read ${file} from \`deploy.flatpak.modules\`: ${errorMessage(error)}`, {
            cause: error,
        });
    }
};

const resolveItems = (value: unknown, resolveItem: (item: unknown) => unknown): unknown =>
    Array.isArray(value) ? value.flatMap(resolveItem) : value;

const resolveSource = (source: unknown, base: string, place: PlaceFile): unknown[] =>
    typeof source === "string"
        ? [readIncluded(resolve(base, source))].flat().map((included) => resolveEntry(included, base, place))
        : [resolveEntry(source, base, place)];

const resolveModule = (module: unknown, base: string, place: PlaceFile): unknown => {
    if (typeof module !== "string") {
        return resolveEntry(module, base, place);
    }

    const file = resolve(base, module);

    return resolveEntry(readIncluded(file), dirname(file), place);
};

function resolveEntry(entry: unknown, base: string, place: PlaceFile): unknown {
    if (!isRecord(entry)) {
        return entry;
    }

    const resolvePath = (path: unknown): unknown => (typeof path === "string" ? place(resolve(base, path)) : path);

    return {
        ...entry,
        ...optional("path", resolvePath(entry.path)),
        ...optional("paths", resolveItems(entry.paths, resolvePath)),
        ...optional(
            "sources",
            resolveItems(entry.sources, (source) => resolveSource(source, base, place)),
        ),
        ...optional(
            "modules",
            resolveItems(entry.modules, (module) => resolveModule(module, base, place)),
        ),
    };
}

const configuredPaths = (entry: unknown): string[] => {
    if (typeof entry === "string") {
        return [entry];
    }

    return isRecord(entry)
        ? [entry.path, entry.paths, entry.sources, entry.modules].flat().flatMap(configuredPaths)
        : [];
};

const warnManifestPaths = (settings: DeploySettings, modules: unknown[]): void => {
    if (modules.flatMap(configuredPaths).every((path) => isAbsolute(path) && !isSourceMode(settings))) {
        return;
    }

    warn(
        "GTKX 3 will resolve the paths in `deploy.flatpak.modules` from the project root instead of the folder of " +
            "the generated manifest. Write them from the project root, then set future.v3ProjectModulePaths to " +
            "resolve them so now.",
    );
};

const stageFile = ({ paths }: DeploySettings, dir: string, file: string): string => {
    const source = realpathSync(file);

    if (![file, source].every((path) => isPathInside(paths.root, path))) {
        throw new Error(
            `Cannot use ${file} in \`deploy.flatpak.modules\`: a source-mode manifest is published with the files of ` +
                `its modules, so each has to be inside ${paths.root}. Move it into the project.`,
        );
    }

    const staged = join(MODULES_DIR, relative(paths.root, file));
    copyTree(source, join(dir, staged));

    return staged;
};

const resolveModules = (settings: DeploySettings, dir: string): unknown[] => {
    const modules = settings.deploy.flatpak?.modules ?? [];

    if (!settings.areModulePathsFromRoot) {
        warnManifestPaths(settings, modules);

        return modules;
    }

    const place: PlaceFile = isSourceMode(settings)
        ? (file) => stageFile(settings, dir, file)
        : (file) => relative(dir, file);

    return modules.map((module) => resolveModule(module, settings.paths.root, place));
};

export { resolveModules };
