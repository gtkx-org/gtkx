import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const workspace = join(import.meta.dirname, "..");
const ADDON = `native.linux-${process.arch}-gnu.node`;

/**
 * Installs a copy of `examples/hello-world` in a directory outside the workspace, with the GTKX packages as they are
 * published and the portable native addon, and packages it there with `gtkx.packages.config.ts`. The copy generates
 * its own bindings: those of the workspace open GtkSourceView and WebKit, which need the distribution's GTK.
 *
 * @param directory - Where to install the copy.
 * @param targets - The package formats, as `gtkx deploy --target` takes them.
 * @returns The directory that holds the packages.
 */
const deployHelloWorld = (directory: string, targets: string): string => {
    execFileSync(
        resolveExecutable("pnpm"),
        ["--config.inject-workspace-packages=true", "--filter", "hello-world", "deploy", directory],
        { cwd: workspace, stdio: "inherit" },
    );

    const runtime = createRequire(join(directory, "package.json")).resolve("@gtkx/runtime/package.json");
    const native = createRequire(runtime).resolve("@gtkx/native/package.json");
    copyFileSync(join(workspace, "packages/native/build/portable", ADDON), join(dirname(native), ADDON));

    execFileSync(
        join(directory, "node_modules/.bin/gtkx"),
        ["deploy", "--config", "gtkx.packages.config.ts", "--target", targets],
        { cwd: directory, env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" }, stdio: "inherit" },
    );

    return join(directory, "build/out");
};

export { deployHelloWorld };
