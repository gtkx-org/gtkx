import { defineConfig, mergeConfig } from "@gtkx/config";
import e2e from "./gtkx.config.js";

export default mergeConfig(e2e, defineConfig({ elements: { behaviors: "./tests/fixtures/plot-elements.ts" } }));
