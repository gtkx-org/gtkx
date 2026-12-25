import { execFile } from "node:child_process";
import {
    copyFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempDisposableSync,
    readFileSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const execute = promisify(execFile);
const workspace = fileURLToPath(new URL("../../..", import.meta.url));
const packageRoot = join(workspace, "packages/codegen");
const configRoot = join(workspace, "packages/config");

const readDependencies = (root: string): string[] => {
    const { dependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
        dependencies: Record<string, string>;
    };

    return Object.keys(dependencies);
};

const linkPackage = (source: string, destination: string): void => {
    mkdirSync(dirname(destination), { recursive: true });
    symlinkSync(source, destination, "dir");
};

const copyBuiltPackage = (root: string, destination: string): void => {
    mkdirSync(destination, { recursive: true });
    copyFileSync(join(root, "package.json"), join(destination, "package.json"));
    cpSync(join(root, "dist"), join(destination, "dist"), { recursive: true });
};

/** Installs codegen without renderer and native artifacts in a project, and returns the arguments that run its CLI. */
const installCodegen = (projectRoot: string): string[] => {
    const modules = join(projectRoot, "node_modules");
    const codegen = join(modules, "@gtkx/codegen");
    const config = join(modules, "@gtkx/config");
    copyBuiltPackage(packageRoot, codegen);
    cpSync(join(packageRoot, "overrides"), join(codegen, "overrides"), { recursive: true });
    copyBuiltPackage(configRoot, config);

    for (const name of readDependencies(configRoot)) {
        linkPackage(join(configRoot, "node_modules", name), join(config, "node_modules", name));
    }

    const unbuiltPackages = new Set(["@gtkx/react", "@gtkx/runtime", "@gtkx/native", "@gtkx/cairo"]);
    for (const name of new Set([...readDependencies(packageRoot), "@gtkx/react", "react"])) {
        const destination = join(modules, name);

        if (unbuiltPackages.has(name)) {
            mkdirSync(destination, { recursive: true });
            copyFileSync(
                join(workspace, "packages", name.slice("@gtkx/".length), "package.json"),
                join(destination, "package.json"),
            );
        } else if (name !== "@gtkx/config") {
            linkPackage(join(name === "react" ? workspace : packageRoot, "node_modules", name), destination);
        }
    }

    writeFileSync(
        join(projectRoot, "gtkx.config.base.ts"),
        'import { defineConfig } from "@gtkx/config"; export default defineConfig({ applicationId: "org.gtkx.bindings", libraries: ["Gio-2.0"] });',
    );

    return [join(codegen, "dist/cli.js"), "--cwd", projectRoot, "--config", "gtkx.config.base.ts"];
};

it("generates and reuses bindings before renderer and native artifacts exist", async ({ signal }) => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-bindings-cli-"));
    const modules = join(directory.path, "node_modules");
    const args = installCodegen(directory.path);
    await execute(process.execPath, args, { signal });

    const bindingFiles = [join(modules, "@gtkx/gi/gio/index.d.ts"), join(modules, "@gtkx/jsx/gtk/index.d.ts")];
    const bindingIdentities = () =>
        bindingFiles.map((file) => {
            const { ino, mtimeNs } = statSync(file, { bigint: true });

            return { ino, mtimeNs };
        });
    const initialBindings = bindingIdentities();
    expect(existsSync(join(directory.path, ".gtkx/reference"))).toBe(false);
    expect(existsSync(join(directory.path, "AGENTS.md"))).toBe(false);
    await execute(process.execPath, args, { signal });
    expect(bindingIdentities()).toEqual(initialBindings);
    const forcedRuns = await Promise.all([
        execute(process.execPath, [...args, "--force"], { signal }),
        execute(process.execPath, [...args, "--force"], { signal }),
    ]);
    for (const { stdout, stderr } of forcedRuns) {
        expect(`${stdout}${stderr}`).toContain("regenerated bindings");
    }
    expect(bindingIdentities()).toEqual(initialBindings);
    await execute(process.execPath, args, { signal });
    expect(bindingIdentities()).toEqual(initialBindings);
});

it("regenerates the bindings when an element table of the config package changes", async ({ signal }) => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-bindings-cli-"));
    const modules = join(directory.path, "node_modules");
    const args = installCodegen(directory.path);
    const readPropsBase = () =>
        /GtkCustomFilterPropsBase(?:<Self>)?(?=, GtkFilterProps)/.exec(
            readFileSync(join(modules, "@gtkx/jsx/gtk/gtk.d.ts"), "utf8"),
        )?.[0];
    await execute(process.execPath, args, { signal });
    expect(readPropsBase()).toBe("GtkCustomFilterPropsBase");

    const tables = join(modules, "@gtkx/config/dist/builtin-elements.js");
    writeFileSync(
        tables,
        readFileSync(tables, "utf8").replace(
            "const SELF_TYPED_PROPS = [",
            'const SELF_TYPED_PROPS = [internal("GtkCustomFilterProps"), ',
        ),
    );
    await execute(process.execPath, args, { signal });

    expect(readPropsBase()).toBe("GtkCustomFilterPropsBase<Self>");
});
