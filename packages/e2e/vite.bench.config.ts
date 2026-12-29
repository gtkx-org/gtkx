import gtkx from "@gtkx/cli/vitest-plugin";
import { globSync } from "node:fs";
import { defineConfig } from "vite";

const BENCHMARKS = globSync("**/*.bench.{ts,tsx}", { cwd: "bench" });

export default defineConfig({
    plugins: gtkx(),
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    ssr: { noExternal: true, external: ["@gtkx/native", "vitest"] },
    build: {
        ssr: true,
        outDir: "dist/bench",
        rolldownOptions: {
            input: Object.fromEntries(BENCHMARKS.map((file) => [file.replace(/\.tsx?$/, ""), `bench/${file}`])),
        },
    },
});
