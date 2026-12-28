import type { Config } from "@gtkx/config";
import type { InlineConfig, Plugin } from "vite";
import { warn } from "@gtkx/utils";
import { basename } from "node:path";

type ProjectViteOptions = Pick<InlineConfig, "configFile" | "plugins">;

const gtkxViteConfigWarning = (): Plugin => ({
    name: "gtkx:vite-config-warning",

    configResolved({ configFile }) {
        if (configFile !== undefined) {
            warn(
                `GTKX 3 will ignore ${basename(configFile)}. Move its plugins to vite.plugins in gtkx.config.ts ` +
                    "and its test options to vitest.config.ts, then set future.v3IgnoredViteConfig to ignore it now.",
            );
        }
    },
});

const projectViteOptions = ({ future, vite }: Config): ProjectViteOptions =>
    future?.v3IgnoredViteConfig === true
        ? { configFile: false, plugins: vite?.plugins ?? [] }
        : { plugins: [vite?.plugins, gtkxViteConfigWarning()] };

export { projectViteOptions, type ProjectViteOptions };
