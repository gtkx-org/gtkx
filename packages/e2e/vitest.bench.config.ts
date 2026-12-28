import codspeed from "@codspeed/vitest-plugin";
import gtkx from "@gtkx/vitest";
import { defineConfig } from "vitest/config";

export default defineConfig({
    root: "dist/bench",
    plugins: [gtkx(), codspeed()],
    test: {
        name: "benchmarks",
        env: { GSETTINGS_BACKEND: "memory", GDK_DEBUG: "no-vsync" },
        testTimeout: 300_000,
        experimental: { viteModuleRunner: false },
    },
});
