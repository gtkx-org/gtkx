import { resolveExecutable } from "@gtkx/utils";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const PLATFORM = `linux-${process.arch}-gnu`;
const BINARY = `native.${PLATFORM}.node`;
const JAVASCRIPT = `index.${PLATFORM}.js`;
const DECLARATIONS = `index.${PLATFORM}.d.ts`;

const build = (directory: string, ...args: string[]) =>
    spawnSync(process.execPath, [fileURLToPath(new URL("./build.ts", import.meta.url)), ...args], {
        cwd: directory,
        encoding: "utf8",
        timeout: 10_000,
    });

const stage = (directory: string, binary: Buffer): void => {
    const artifacts = join(directory, "artifacts");
    mkdirSync(artifacts, { recursive: true });

    const files = new Map<string, Buffer | string>([
        [BINARY, binary],
        [JAVASCRIPT, "export const staged = true;"],
        [DECLARATIONS, "export declare const staged: true;"],
    ]);

    for (const [name, contents] of files) {
        writeFileSync(join(artifacts, name), contents);
        const checksum = createHash("sha256").update(contents).digest("hex");
        writeFileSync(join(artifacts, `${name}.sha256`), `${checksum}  ${name}\n`);
    }
};

const compileLibrary = (directory: string, source: string): Buffer => {
    const library = join(directory, "library.so");

    execFileSync(resolveExecutable("gcc"), ["-shared", "-fPIC", "-D_GNU_SOURCE", "-x", "c", "-o", library, "-"], {
        input: source,
    });

    return readFileSync(library);
};

test("native release builds restore only checksum-verified staged artifacts", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-native-release-"));
    const artifacts = join(directory.path, "artifacts");
    const binary = compileLibrary(directory.path, "int answer(void) { return 42; }");
    stage(directory.path, binary);
    const restored = build(directory.path, "--from-artifacts");
    expect(restored.status).toBe(0);
    expect(readFileSync(join(directory.path, BINARY))).toEqual(binary);
    expect(readFileSync(join(directory.path, "index.js"), "utf8")).toBe("export const staged = true;");
    expect(readFileSync(join(directory.path, "index.d.ts"), "utf8")).toBe("export declare const staged: true;");
    writeFileSync(join(artifacts, JAVASCRIPT), "corrupt artifact");
    const corrupted = build(directory.path, "--from-artifacts");
    expect(corrupted.status).not.toBe(0);
    expect(readFileSync(join(directory.path, "index.js"), "utf8")).toBe("export const staged = true;");
    stage(directory.path, binary);
    const withBuildFlags = build(directory.path, "--from-artifacts", "--debug");
    expect(withBuildFlags.status).not.toBe(0);
});

test("native release builds refuse a binary that needs a newer glibc than Node.js", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-native-release-"));

    stage(
        directory.path,
        compileLibrary(directory.path, "#include <unistd.h>\nint answer(void) { return (int)gettid(); }"),
    );

    expect(build(directory.path, "--from-artifacts").status).not.toBe(0);
    expect(existsSync(join(directory.path, BINARY))).toBe(false);

    stage(
        directory.path,
        compileLibrary(directory.path, "#include <fcntl.h>\nint answer(void) { return fcntl64(0, F_GETFD); }"),
    );

    expect(build(directory.path, "--from-artifacts").status).toBe(0);
});
