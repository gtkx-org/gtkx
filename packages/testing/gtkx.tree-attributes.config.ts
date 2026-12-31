import { defineConfig, mergeConfig } from "@gtkx/config";
import testing from "./gtkx.config.js";

export default mergeConfig(testing, defineConfig({ future: { v3AccessibleTreeAttributes: true } }));
