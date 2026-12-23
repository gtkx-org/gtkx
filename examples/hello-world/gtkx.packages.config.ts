import { defineConfig, mergeConfig } from "@gtkx/config";
import glitter from "./gtkx.glitter.config.js";

export default mergeConfig(
    glitter,
    defineConfig({
        codegen: true,
        deploy: { flatpak: { shouldUseRofilesFuse: false, shouldInstall: true, shouldEmitBundle: false } },
    }),
);
