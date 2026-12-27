import {
    existsSync,
    mkdirSync,
    mkdtempDisposableSync,
    readdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveGlitterArgs, resolveGlitterDirs, resolveGlitterGirPath } from "../src/internal.js";

const PLATFORM = `@gtkx/glitter-linux-${process.arch}-gnu`;
const FOLDERS = ["base", "gir", "gtksourceview", "libshumate", "vte"];

const state = { root: "", store: "" };
const warnings = vi.spyOn(process.stderr, "write");

const writeManifest = (directory: string, name: string, version: string): void => {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "package.json"), JSON.stringify({ name, version }));
};

/** Installs `@gtkx/glitter` as pnpm does: only the package itself is in the project's `node_modules`. */
const installGlitter = (version = "50.99.0"): string => {
    const scope = join(state.store, "node_modules/@gtkx");
    const platform = join(scope, `glitter-linux-${process.arch}-gnu`);
    writeManifest(join(scope, "glitter"), "@gtkx/glitter", version);
    writeManifest(platform, PLATFORM, version);

    for (const folder of FOLDERS) {
        mkdirSync(join(platform, folder, "lib"), { recursive: true });
        writeFileSync(join(platform, folder, "lib", `${folder}.so`), version);
    }

    mkdirSync(join(state.root, "node_modules/@gtkx"), { recursive: true });
    symlinkSync(join(scope, "glitter"), join(state.root, "node_modules/@gtkx/glitter"));

    return platform;
};

describe("a project's Glitter", () => {
    beforeEach(() => {
        const directory = realpathSync(mkdtempDisposableSync(join(tmpdir(), "gtkx-config-glitter-")).path);
        state.root = join(directory, "app");
        state.store = join(directory, "store");
        mkdirSync(state.root);
        vi.stubEnv("XDG_CACHE_HOME", join(directory, "cache"));
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
        warnings.mockReset().mockReturnValue(true);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.mocked(fetch).mockRestore();
        rmSync(join(state.root, ".."), { recursive: true });
    });

    it.each([{ glitter: true }, { future: { v3UseGlitter: true } }])(
        "comes from the installed package without a download with %j",
        async (config) => {
            const platform = installGlitter();

            await expect(resolveGlitterDirs(config, state.root, process.arch)).resolves.toEqual([
                join(platform, "base"),
            ]);
            await expect(resolveGlitterArgs(config, state.root)).resolves.toEqual([
                "--require",
                join(platform, "base/glitter.node"),
            ]);
            await expect(resolveGlitterGirPath(config, state.root, ["Vte-3.91"], [])).resolves.toEqual([
                join(platform, "vte/share/gir-1.0"),
                join(platform, "gir"),
            ]);
            expect(fetch).not.toHaveBeenCalled();
            expect(warnings).not.toHaveBeenCalled();
        },
    );

    it("has the other libraries that the project uses in one folder with GTK", async () => {
        installGlitter();
        const filesFor = async (libraries: string[]) => {
            const [directory = ""] = await resolveGlitterDirs({ glitter: true, libraries }, state.root, process.arch);

            return readdirSync(join(directory, "lib")).toSorted();
        };

        expect(await filesFor(["GtkSource-5", "WebKit-6.0"])).toEqual(["base.so", "gtksourceview.so"]);
        expect(await filesFor(["Vte-3.91", "GtkSource-5"])).toEqual(["base.so", "gtksourceview.so", "vte.so"]);
        expect(await filesFor(["WebKit-6.0"])).toEqual(["base.so"]);
    });

    it("is the system's with glitter: false, whatever future.v3UseGlitter says", async () => {
        installGlitter();
        const config = { glitter: false, future: { v3UseGlitter: true } };

        await expect(resolveGlitterDirs(config, state.root, process.arch)).resolves.toEqual([]);
        await expect(resolveGlitterGirPath(config, state.root, [], [])).resolves.toEqual([]);
    });

    it("must be installed with glitter: true", async () => {
        await expect(resolveGlitterDirs({ glitter: true }, state.root, process.arch)).rejects.toThrow();
        await expect(resolveGlitterGirPath({ glitter: true }, state.root, [], [])).rejects.toThrow();
        expect(fetch).not.toHaveBeenCalled();
    });

    it("is downloaded with a warning under the flag alone", async () => {
        await expect(
            resolveGlitterDirs({ future: { v3UseGlitter: true } }, state.root, process.arch),
        ).rejects.toThrow();
        expect(fetch).toHaveBeenCalled();
        expect(warnings).toHaveBeenCalled();
    });

    it("needs the package of the architecture, which a caller can provide", async () => {
        const platform = installGlitter("50.99.1");
        const other = join(state.root, "other");
        const requests: string[] = [];
        rmSync(platform, { recursive: true });

        await expect(resolveGlitterDirs({ glitter: true }, state.root, process.arch)).rejects.toThrow();
        await expect(resolveGlitterGirPath({ glitter: true }, state.root, [], [])).rejects.toThrow();
        await expect(
            resolveGlitterDirs({ glitter: true }, state.root, process.arch, (name, version) => {
                requests.push(`${name}@${version}`);

                return Promise.resolve(other);
            }),
        ).resolves.toEqual([join(other, "base")]);
        expect(requests).toEqual([`${PLATFORM}@50.99.1`]);
    });

    it("is not looked up where a source Flatpak has built it", async () => {
        vi.stubEnv("GTKX_GLITTER_PREFIX", "/app");

        await expect(resolveGlitterDirs({ glitter: true }, state.root, process.arch)).resolves.toEqual([]);
        await expect(resolveGlitterGirPath({ glitter: true }, state.root, [], [])).resolves.toEqual([
            "/app/share/gir-1.0",
        ]);
        expect(existsSync(join(state.root, "node_modules"))).toBe(false);
    });
});
