import { defineConfig, mergeConfig } from "@gtkx/config";
import e2e from "./gtkx.config.js";

export default mergeConfig(e2e, defineConfig({ future: { v3StyleManagerElementErrors: true } }));
