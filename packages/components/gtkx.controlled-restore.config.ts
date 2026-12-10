import { defineConfig, mergeConfig } from "@gtkx/config";
import components from "./gtkx.config.js";

export default mergeConfig(components, defineConfig({ future: { v3ControlledRestore: true } }));
