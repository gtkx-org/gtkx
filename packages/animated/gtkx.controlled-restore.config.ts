import { defineConfig, mergeConfig } from "@gtkx/config";
import animated from "./gtkx.config.js";

export default mergeConfig(animated, defineConfig({ future: { v3ControlledRestore: true } }));
