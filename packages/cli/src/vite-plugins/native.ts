import type { Plugin, Rollup } from "vite";
import { GLITTER_LOADER_FILENAME } from "@gtkx/config/internal";
import { cpSync, readFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { BINDING_FILENAME } from "../deploy/native-addon.js";
import { resolveBinding, resolveNativeManifest } from "../internal/native-binding.js";
import { isInstalled, packageForModule } from "./build-manifest.js";
import { isAddon } from "./is-addon.js";
import { stripQuery } from "./strip-query.js";

type AddonReferences = {
    glitter: string[];
    binding: string;
};

const GLITTER_DIRNAME = "glitter";
const LOCAL_ADDON = /^\.\.?\/(?:.*\.node|(?:.*\/)?build\/(?:Release|Debug)\/[^/.]+)$/;
const ADDON_FILE = /(?:\.node)?$/;
const ADDON_GUIDE_URL = "https://gtkx.dev/v2/guide/advanced-packaging#additional-native-addons";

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

const missingAddonModule = (root: string, addon: string): string => {
    const message = `Cannot find module '${relative(root, addon)}'`;

    return `module.exports = (() => {
        throw Object.assign(new Error(${JSON.stringify(message)}), { code: "MODULE_NOT_FOUND" });
    })();`;
};

const addonLoader = (root: string, importer: string): string => {
    const source = packageForModule(importer);

    return source !== null && isInstalled(source) ? source.manifest.name : relative(root, importer);
};

const addonUrlSpecifier = (root: string, addon: string): string => {
    const source = packageForModule(addon);

    return source !== null && isInstalled(source)
        ? `${source.manifest.name}/${relative(source.dir, addon)}?url`
        : `${relative(root, addon)}?url`;
};

const addonAdvice = (root: string, addon: string): string =>
    `Import the addon file itself with ?url, such as "${addonUrlSpecifier(root, addon)}", and load it with ` +
    'createRequire; see "Additional native addons" in the Advanced Packaging guide: ' +
    ADDON_GUIDE_URL;

const bundledAddonMessage = (root: string, addon: string, importer: string): string =>
    `${addonLoader(root, importer)} loads the native addon ${relative(root, addon)}, which gtkx build cannot ` +
    `bundle. ${addonAdvice(root, addon)}`;

function gtkxNative(root: string, glitterDirs: string[]): Plugin {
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
            addons = {
                glitter: glitterDirs.map((dir) =>
                    this.emitFile({
                        type: "asset",
                        fileName: `${GLITTER_DIRNAME}/${GLITTER_LOADER_FILENAME}`,
                        source: readFileSync(join(dir, GLITTER_LOADER_FILENAME)),
                    }),
                ),
                binding: this.emitFile({
                    type: "asset",
                    fileName: BINDING_FILENAME,
                    source: resolvePlatformBinary(root),
                }),
            };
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
            return isAddon(id) ? { code: missingAddonModule(root, id), moduleType: "js" } : null;
        },

        transform(code, id) {
            return transformLoader(code, id, loaderPath(), addons);
        },

        resolveFileUrl({ referenceId, relativePath }) {
            if (addons === null || ![...addons.glitter, addons.binding].includes(referenceId)) {
                return null;
            }

            return JSON.stringify(relativePath.startsWith("../") ? relativePath : `./${relativePath}`);
        },

        writeBundle() {
            const outDir = resolve(root, this.environment.config.build.outDir);

            for (const dir of glitterDirs) {
                cpSync(dir, join(outDir, GLITTER_DIRNAME), { recursive: true });
            }
        },
    };
}

export { addonAdvice, bundledAddonMessage, GLITTER_DIRNAME, gtkxNative };
