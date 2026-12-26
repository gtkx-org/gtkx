import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vitest/config";
import { workspaceAliases } from "./scripts/resolve-workspace-aliases.js";

const INLINE_DEPS: RegExp[] = [/@gtkx\/(?!native)/, /[/\\]\.gtkx[/\\]/];
const BINDINGS_LINK = fileURLToPath(new URL("node_modules/@gtkx/gi", import.meta.url));
const RECORD_LOADED_GTK = fileURLToPath(new URL("scripts/record-loaded-gtk.ts", import.meta.url));

const bindingsCacheKey: Plugin = {
    name: "gtkx:bindings-cache-key",
    configureVitest({ defineCacheKeyGenerator }) {
        const generation = existsSync(BINDINGS_LINK) ? realpathSync(BINDINGS_LINK) : "";
        defineCacheKeyGenerator(() => generation);
    },
};

const sourceResolveConfig = defineConfig({
    plugins: [bindingsCacheKey],
    resolve: {
        alias: [...workspaceAliases].map(([specifier, replacement]) => ({
            find: new RegExp(`^${RegExp.escape(specifier)}$`),
            replacement,
        })),
    },
    test: {
        setupFiles: process.env.CI === undefined ? [] : [RECORD_LOADED_GTK],
        env: { NODE_DISABLE_COMPILE_CACHE: "1" },
        server: {
            deps: {
                inline: INLINE_DEPS,
            },
        },
    },
});

export { sourceResolveConfig };
