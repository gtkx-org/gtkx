import type { Plugin, Rollup } from "vite";
import { GLITTER_LOADER_FILENAME } from "@gtkx/config/internal";
import { GLITTER_PACKAGE, isPathWithin, warn } from "@gtkx/utils";
import { cpSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { arch, platform } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { BINDING_FILENAME } from "../deploy/native-addon.js";
import { addonLibraries } from "../internal/addon-libraries.js";
import { resolveBinding, resolveNativeManifest, resolveRuntimeManifest } from "../internal/native-binding.js";
import { ADDON_EXTENSION, isAddon } from "./is-addon.js";
import { pathDigest } from "./path-digest.js";
import { stripQuery } from "./strip-query.js";

type AddonReferences = {
    glitter: string[];
    binding: string;
};

const GLITTER_DIRNAME = "glitter";
const GLITTER_LOADER_PATH = `${GLITTER_DIRNAME}/${GLITTER_LOADER_FILENAME}`;
const LOCAL_ADDON = /^\.\.?\/(?:.*\.node|(?:.*\/)?build\/(?:Release|Debug)\/[^/.]+)$/;
const ADDON_FILE = /(?:\.node)?$/;
const ADDON_URL = /\.node\?url$/;
const ADDON_GUIDE_URL = "https://gtkx.dev/v2/guide/advanced-packaging#additional-native-addons";
const RUNTIME_COPY = /^.*\/node_modules\/@gtkx\/runtime(?=\/)/;

const GLITTER_UNDECIDED =
    "The built app loads the system's GTK and libadwaita. GTKX 3 will build it with its own copies of " +
    `them; install ${GLITTER_PACKAGE} and set \`glitter: true\` to do so now, or keep the ` +
    "system's with `glitter: false`.";

function resolvePlatformBinary(root: string): Buffer {
    const currentPlatform = platform();

    if (currentPlatform !== "linux") {
        throw new Error(`Unsupported build platform: ${currentPlatform}, only Linux is supported`);
    }

    const currentArch = arch();

    if (currentArch !== "x64" && currentArch !== "arm64") {
        throw new Error(`Unsupported build architecture: ${currentArch}, only x64 and arm64 are supported`);
    }

    const binary = resolveBinding(root, currentArch);

    if (binary === undefined) {
        throw new Error(`Cannot find the @gtkx/native binary for linux-${currentArch}-gnu`);
    }

    return readFileSync(binary);
}

const requireAddon = (referenceId: string): string =>
    `__gtkxCreateRequire(import.meta.url)(import.meta.ROLLUP_FILE_URL_${referenceId})`;

function rewriteLoader(code: string, addons: AddonReferences): string {
    const idents: string[] = [];

    for (const match of code.matchAll(/export\s*\{\s*([A-Za-z0-9_$]+)\s*\}/g)) {
        const ident = match[1];

        if (ident) {
            idents.push(ident);
        }
    }

    const bindings = idents.join(", ");

    return [
        'import { createRequire as __gtkxCreateRequire } from "node:module";',
        ...addons.glitter.map((referenceId) => `${requireAddon(referenceId)};`),
        `const __gtkxNative = ${requireAddon(addons.binding)};`,
        `const { ${bindings} } = __gtkxNative;`,
        `export { ${bindings} };`,
    ].join("\n");
}

const transformLoader = (
    code: string,
    id: string,
    loaderPath: string,
    addons: AddonReferences | null,
): Rollup.SourceDescription | null => {
    if (stripQuery(id) !== loaderPath) {
        return null;
    }

    if (addons === null) {
        throw new Error("Cannot render the native loader before its binary has been emitted");
    }

    return { code: rewriteLoader(code, addons), map: { mappings: "" } };
};

const requiredAddonModule = (referenceId: string): string =>
    [
        'import { createRequire as __gtkxCreateRequire } from "node:module";',
        `const addon = ${requireAddon(referenceId)};`,
        'export { addon as "module.exports" };',
    ].join("\n");

const missingAddonModule = (root: string, addon: string): string => {
    const message = `Cannot find module '${relative(root, addon)}'`;

    return `module.exports = (() => {
        throw Object.assign(new Error(${JSON.stringify(message)}), { code: "MODULE_NOT_FOUND" });
    })();`;
};

const relativeSpecifier = (path: string): string => (path.startsWith("../") ? path : `./${path}`);

const bundledAddonMessage = (root: string, addon: string, importer: string, specifier: string): string => {
    const imported = isAbsolute(specifier) ? relativeSpecifier(relative(dirname(importer), addon)) : specifier;

    return (
        `${relative(root, importer)} loads the native addon ${relative(root, addon)}, which gtkx build cannot ` +
        `bundle. Import the addon file itself with ?url, such as "${imported}?url", and load it with ` +
        `createRequire; see "Additional native addons" in the Advanced Packaging guide: ${ADDON_GUIDE_URL}`
    );
};

const commonDirectory = (directory: string, paths: string[]): string =>
    paths.every((path) => isPathWithin(directory, path)) ? directory : commonDirectory(dirname(directory), paths);

const emitAddon = (ctx: Rollup.PluginContext, root: string, addon: string): string => {
    const libraries = addonLibraries(addon);
    const base = commonDirectory(dirname(addon), libraries);
    const { assetsDir } = ctx.environment.config.build;
    const directory = posix.join(assetsDir, `${basename(addon, ADDON_EXTENSION)}-${pathDigest(root, addon)}`);

    const emit = (path: string): string =>
        ctx.emitFile({
            type: "asset",
            fileName: posix.join(directory, relative(base, path)),
            originalFileName: relative(root, realpathSync(path)),
            source: readFileSync(path),
        });

    libraries.forEach(emit);

    return emit(addon);
};

const addonModule = (ctx: Rollup.PluginContext, root: string, id: string): string | null => {
    if (ADDON_URL.test(id)) {
        return `export default import.meta.ROLLUP_FILE_URL_${emitAddon(ctx, root, stripQuery(id))};`;
    }

    if (!isAddon(id)) {
        return null;
    }

    return existsSync(id) ? requiredAddonModule(emitAddon(ctx, root, id)) : missingAddonModule(root, id);
};

const loadAddon = (ctx: Rollup.PluginContext, root: string, id: string): Rollup.SourceDescription | null => {
    const code = addonModule(ctx, root, id);

    return code === null ? null : { code, map: { mappings: "" }, moduleType: "js" };
};

const hasModule = (bundle: Rollup.OutputBundle, path: string): boolean =>
    Object.values(bundle).some(
        (output) => output.type === "chunk" && output.moduleIds.some((id) => stripQuery(id) === path),
    );

const emitNativeAddons = (ctx: Rollup.PluginContext, root: string, glitterDirs: string[]): AddonReferences => ({
    glitter: glitterDirs.map((dir) =>
        ctx.emitFile({
            type: "asset",
            fileName: GLITTER_LOADER_PATH,
            source: readFileSync(join(dir, GLITTER_LOADER_FILENAME)),
        }),
    ),
    binding: ctx.emitFile({
        type: "asset",
        fileName: BINDING_FILENAME,
        source: resolvePlatformBinary(root),
    }),
});

const addonFileUrl = (loaderPath: string, moduleId: string, relativePath: string): string | null =>
    isAddon(moduleId) || stripQuery(moduleId) === loaderPath ? JSON.stringify(relativeSpecifier(relativePath)) : null;

const checkRuntimeCopies = (bundle: Rollup.OutputBundle, root: string): void => {
    const runtime = dirname(resolveRuntimeManifest(root));

    for (const output of Object.values(bundle)) {
        const copies = output.type === "chunk" ? output.moduleIds.map((id) => RUNTIME_COPY.exec(id)?.[0]) : [];
        const second = copies.find((copy) => copy !== undefined && copy !== runtime);

        if (second !== undefined) {
            throw new Error(
                `The app would load two copies of @gtkx/runtime, ${runtime} and ${second}, which do not share ` +
                    "their widgets, signals and types. This usually means that a linked package resolves GTKX from " +
                    "its own node_modules, or that GTKX packages are on different versions. Move every GTKX package " +
                    "to one version with gtkx upgrade, and install a library from its packed tarball or a workspace " +
                    "instead of linking a checkout that has its own node_modules.",
            );
        }
    }
};

function gtkxNative(root: string, glitterDirs: string[], isGlitterUndecided: boolean): Plugin {
    let cachedLoaderPath: string | undefined;
    let addons: AddonReferences | null = null;

    const loaderPath = (): string => {
        cachedLoaderPath ??= join(dirname(resolveNativeManifest(root)), "index.js");

        return cachedLoaderPath;
    };

    return {
        name: "gtkx:native",
        enforce: "pre",
        apply: "build",

        buildStart() {
            addons = emitNativeAddons(this, root, glitterDirs);
        },

        resolveId: {
            filter: { id: LOCAL_ADDON },

            async handler(source, importer, options) {
                if (importer === undefined || options.kind !== "require-call") {
                    return null;
                }

                const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });

                return resolved ?? resolve(dirname(importer), source.replace(ADDON_FILE, ".node"));
            },
        },

        load(id) {
            return loadAddon(this, root, id);
        },

        transform(code, id) {
            return transformLoader(code, id, loaderPath(), addons);
        },

        resolveFileUrl: ({ moduleId, relativePath }) => addonFileUrl(loaderPath(), moduleId, relativePath),

        generateBundle(_options, bundle) {
            if (!hasModule(bundle, loaderPath())) {
                delete bundle[BINDING_FILENAME];
                delete bundle[GLITTER_LOADER_PATH];
            } else if (isGlitterUndecided) {
                warn(GLITTER_UNDECIDED);
            }
        },

        writeBundle(_options, bundle) {
            if (bundle[GLITTER_LOADER_PATH] === undefined) {
                return;
            }

            const outDir = resolve(root, this.environment.config.build.outDir);

            for (const dir of glitterDirs) {
                cpSync(dir, join(outDir, GLITTER_DIRNAME), { recursive: true });
            }
        },
    };
}

export { bundledAddonMessage, checkRuntimeCopies, GLITTER_DIRNAME, GLITTER_LOADER_PATH, gtkxNative };
