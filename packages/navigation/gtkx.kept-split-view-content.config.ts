import { defineConfig, mergeConfig } from "@gtkx/config";
import navigation from "./gtkx.config.js";

export default mergeConfig(navigation, defineConfig({ future: { v3KeptSplitViewContent: true } }));
