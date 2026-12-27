import {
    downloadGlitter,
    downloadGlitterFlatpak,
    GLITTER_VERSION,
    isGtkxPackage,
    resolveExecutable,
} from "@gtkx/utils";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = { root: "", releases: "" };

const listUnpacked = (): string[] =>
    readdirSync(state.releases, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);

describe("glitter", () => {
    beforeEach(() => {
        state.root = mkdtempSync(join(tmpdir(), "gtkx-glitter-"));
        state.releases = join(state.root, "cache/gtkx/glitter", GLITTER_VERSION);
        vi.stubEnv("XDG_CACHE_HOME", join(state.root, "cache"));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        rmSync(state.root, { recursive: true });
    });

    it("downloads the release once for several callers and finds it again without a network", async () => {
        const folders = await Promise.all([
            downloadGlitterFlatpak(),
            downloadGlitterFlatpak(),
            downloadGlitterFlatpak(),
        ]);
        const [folder = ""] = folders;
        expect(new Set(folders).size).toBe(1);
        expect(listUnpacked()).toEqual([`glitter-${GLITTER_VERSION}-flatpak`]);
        expect(existsSync(join(folder, "glitter.json"))).toBe(true);

        vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
        await expect(downloadGlitterFlatpak()).resolves.toBe(folder);
    });

    it("refuses an archive with another digest", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response("other libraries")));

        await expect(downloadGlitter("x64")).rejects.toThrow();
        expect(listUnpacked()).toEqual([]);
    });

    it("fails without a network", async () => {
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

        await expect(downloadGlitter("x64")).rejects.toThrow();
        expect(listUnpacked()).toEqual([]);
    });

    it("downloads nothing where a tool that unpacks the release is missing", async () => {
        const fetch = vi.spyOn(globalThis, "fetch");
        const bin = join(state.root, "bin");
        mkdirSync(bin);
        symlinkSync(resolveExecutable("tar"), join(bin, "tar"));
        vi.stubEnv("PATH", bin);

        await expect(downloadGlitter("x64")).rejects.toThrow();
        expect(fetch).not.toHaveBeenCalled();
    });

    it("refuses an architecture that the release has no build for", async () => {
        await expect(downloadGlitter("riscv64")).rejects.toThrow();
    });

    it("is not one of the packages that GTKX publishes at one version", () => {
        expect(["@gtkx/react", "@gtkx/native-linux-x64-gnu", "create-gtkx"].filter(isGtkxPackage)).toHaveLength(3);
        expect(["@gtkx/glitter", "@gtkx/glitter-linux-x64-gnu", "react"].filter(isGtkxPackage)).toEqual([]);
    });
});
