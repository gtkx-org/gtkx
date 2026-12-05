import { defineConfig, mergeConfig } from "@gtkx/config";
import helloWorld from "./gtkx.config.js";

export default mergeConfig(helloWorld, defineConfig({ future: { v3UntouchedEnvironment: true } }));
