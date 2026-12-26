import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GLITTER_LIB_DIR } from "./glitter.ts";
import { verifyNativeArtifacts } from "./verify-artifacts.ts";

const PORTABLE_ARGS = ["--use-napi-cross", "--target-dir", "target/portable", "--output-dir", "build/portable"];

const args = process.argv.slice(2);

const linkVariables = (library: string, directory: string): NodeJS.ProcessEnv => {
    const prefix = `SYSTEM_DEPS_${library.toUpperCase()}_2_0`;

    return {
        [`${prefix}_NO_PKG_CONFIG`]: "1",
        [`${prefix}_SEARCH_NATIVE`]: directory,
        [`${prefix}_LIB`]: `dylib:+verbatim=lib${library}-2.0.so.0`,
    };
};

// The linker of the cross toolchain cannot read the GLib of a current distribution, so the addon links Glitter's.
const portableEnvironment = (): NodeJS.ProcessEnv => {
    const glib = join(GLITTER_LIB_DIR, "glib");

    return {
        ...process.env,
        ...linkVariables("glib", glib),
        ...linkVariables("gobject", glib),
        ...linkVariables("gio", glib),
    };
};

const buildAddon = (buildArgs: string[], env: NodeJS.ProcessEnv): void => {
    const cli = join(dirname(fileURLToPath(import.meta.resolve("@napi-rs/cli/package.json"))), "dist", "cli.js");
    const separator = buildArgs.indexOf("--");
    const napiArgs = separator === -1 ? buildArgs : buildArgs.slice(0, separator);
    const cargoArgs = separator === -1 ? [] : buildArgs.slice(separator + 1);
    execFileSync(
        process.execPath,
        [
            cli,
            "build",
            "--platform",
            "--release",
            "--esm",
            "--no-dts-cache",
            "--no-const-enum",
            ...napiArgs,
            "--",
            "--locked",
            ...cargoArgs,
        ],
        { stdio: "inherit", env },
    );
};

if (args[0] === "--from-artifacts") {
    if (args.length > 1) {
        throw new Error("Staged native release artifacts cannot accept build arguments");
    }

    const artifacts = verifyNativeArtifacts(join(process.cwd(), "artifacts"), process.arch);
    copyFileSync(artifacts.binary, join(process.cwd(), `native.linux-${process.arch}-gnu.node`));
    copyFileSync(artifacts.javascript, join(process.cwd(), "index.js"));
    copyFileSync(artifacts.declarations, join(process.cwd(), "index.d.ts"));
} else if (args[0] === "--portable") {
    buildAddon([...PORTABLE_ARGS, ...args.slice(1)], portableEnvironment());
} else {
    buildAddon(args, process.env);
}
