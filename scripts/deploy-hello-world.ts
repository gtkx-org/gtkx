import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const workspace = join(import.meta.dirname, "..");
const ADDON = `native.linux-${process.arch}-gnu.node`;

const packageHelloWorld = (directory: string, targets: string, ...entry: string[]): string => {
    execFileSync(
        join(directory, "node_modules/.bin/gtkx"),
        ["deploy", "--config", "gtkx.packages.config.ts", "--target", targets, ...entry],
        { cwd: directory, env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" }, stdio: "inherit" },
    );

    return join(directory, "build/out");
};

const deployHelloWorld = (directory: string, targets: string, ...entry: string[]): string => {
    execFileSync(
        resolveExecutable("pnpm"),
        ["--config.inject-workspace-packages=true", "--filter", "hello-world", "deploy", directory],
        { cwd: workspace, stdio: "inherit" },
    );

    const runtime = createRequire(join(directory, "package.json")).resolve("@gtkx/runtime/package.json");
    const native = createRequire(runtime).resolve("@gtkx/native/package.json");
    copyFileSync(join(workspace, "packages/native/build/portable", ADDON), join(dirname(native), ADDON));

    return packageHelloWorld(directory, targets, ...entry);
};

export { deployHelloWorld, packageHelloWorld };
