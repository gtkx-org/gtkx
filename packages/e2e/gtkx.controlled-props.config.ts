import { defineConfig, mergeConfig } from "@gtkx/config";
import controlledRestore from "./gtkx.controlled-restore.config.js";

export default mergeConfig(
    controlledRestore,
    defineConfig({
        elements: { config: { GtkScaleButton: { controlledProps: { value: { signal: "value-changed" } } } } },
    }),
);
