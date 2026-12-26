import {
    GLITTER_VERSION,
    resolveExecutable,
    resolveGlitter,
    resolveGlitterArchives,
    resolveGlitterGir,
} from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const OTHER_VERSION = "50.99";
const RELEASES = "/gtkx-org/glitter/releases/download";

const served: Map<string, Buffer | string> = new Map();
const state = { root: "", cache: "", stopServer: async (): Promise<void> => {} };

const startServer = async () => {
    const server = createServer((request, response) => {
        const body = served.get(request.url ?? "");
        response.writeHead(body === undefined ? 404 : 200).end(body);
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();

    if (address === null || typeof address === "string") {
        throw new Error("The server has no port");
    }

    const { fetch } = globalThis;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);

        return fetch(`http://127.0.0.1:${String(address.port)}${url.pathname}`, init);
    });

    state.stopServer = async () => {
        if (server.listening) {
            server.close();
            server.closeAllConnections();
            await once(server, "close");
        }
    };
};

const createArchive = (name: string, contents: string, file = "VERSION"): Buffer => {
    const folder = join(state.root, name);
    mkdirSync(folder);
    writeFileSync(join(folder, file), contents);

    return execFileSync("tar", ["-cJ", "-C", state.root, name]);
};

const digest = (contents: Buffer): string => createHash("sha256").update(contents).digest("hex");

const publish = (version: string, name: string, archive: Buffer, checksum = digest(archive)): void => {
    served.set(`${RELEASES}/${version}/${name}.tar.xz`, archive);
    served.set(`${RELEASES}/${version}/${name}.tar.xz.sha256`, `${checksum}  ${name}.tar.xz\n`);
};

const readVersion = (folder: string): string => readFileSync(join(folder, "VERSION"), "utf8");

const listUnpacked = (version: string): string[] =>
    readdirSync(join(state.cache, "gtkx/glitter", version), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);

describe("glitter", () => {
    beforeEach(async () => {
        state.root = mkdtempSync(join(tmpdir(), "gtkx-glitter-"));
        state.cache = join(state.root, "cache");
        vi.stubEnv("XDG_CACHE_HOME", state.cache);
        await startServer();
    });

    afterEach(async () => {
        await state.stopServer();
        served.clear();
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
        rmSync(state.root, { recursive: true });
    });

    it("downloads a release once and finds it again without a network", async () => {
        const name = `glitter-${OTHER_VERSION}-linux-arm64`;
        const girName = `glitter-${OTHER_VERSION}-linux-${process.arch}-gir`;
        publish(OTHER_VERSION, name, createArchive(name, "libraries"));
        publish(OTHER_VERSION, girName, createArchive(girName, "gir"));

        const libraries = await resolveGlitter(OTHER_VERSION, "arm64");
        const gir = await resolveGlitterGir(OTHER_VERSION);
        expect(readVersion(libraries)).toBe("libraries");
        expect(readVersion(gir)).toBe("gir");

        await state.stopServer();
        await expect(resolveGlitter(OTHER_VERSION, "arm64")).resolves.toBe(libraries);
        await expect(resolveGlitterGir(OTHER_VERSION)).resolves.toBe(gir);
    });

    it("adds the listed libraries that a release has to a folder of their own", async () => {
        const name = `glitter-${OTHER_VERSION}-linux-x64`;
        publish(OTHER_VERSION, name, createArchive(name, "libraries"));
        for (const library of ["gtksourceview", "vte"]) {
            const archive = createArchive(`${name}-${library}`, library, `NOTICE-${library}`);
            publish(OTHER_VERSION, `${name}-${library}`, archive);
        }
        const filesWith = async (libraries: string[]) =>
            readdirSync(await resolveGlitter(OTHER_VERSION, "x64", libraries)).toSorted();

        expect(await filesWith(["GtkSource-5", "WebKit-6.0"])).toEqual(["NOTICE-gtksourceview", "VERSION"]);
        expect(await filesWith(["Vte-3.91", "GtkSource-5"])).toEqual(["NOTICE-gtksourceview", "NOTICE-vte", "VERSION"]);
        expect(await filesWith(["WebKit-6.0"])).toEqual(["VERSION"]);

        await state.stopServer();
        expect(await filesWith(["GtkSource-5", "Vte-3.91"])).toEqual(["NOTICE-gtksourceview", "NOTICE-vte", "VERSION"]);
    });

    it("lets several callers unpack the same release at once", async () => {
        const name = `glitter-${OTHER_VERSION}-linux-x64`;
        publish(OTHER_VERSION, name, createArchive(name, "libraries"));

        const folders = await Promise.all([
            resolveGlitter(OTHER_VERSION, "x64"),
            resolveGlitter(OTHER_VERSION, "x64"),
            resolveGlitter(OTHER_VERSION, "x64"),
        ]);

        expect(new Set(folders).size).toBe(1);
        expect(folders.map(readVersion)).toEqual(["libraries", "libraries", "libraries"]);
        expect(listUnpacked(OTHER_VERSION)).toEqual([name]);
    });

    it("refuses an archive with another digest", async () => {
        const name = `glitter-${OTHER_VERSION}-linux-x64`;
        const pinnedName = `glitter-${GLITTER_VERSION}-linux-x64`;
        publish(OTHER_VERSION, name, createArchive(name, "libraries"), "0".repeat(64));
        publish(GLITTER_VERSION, pinnedName, createArchive(pinnedName, "libraries"));

        await expect(resolveGlitter(OTHER_VERSION, "x64")).rejects.toThrow();
        await expect(resolveGlitter(GLITTER_VERSION, "x64")).rejects.toThrow();
        expect(listUnpacked(OTHER_VERSION)).toEqual([]);
        expect(listUnpacked(GLITTER_VERSION)).toEqual([]);
    });

    it("works without a network only from an archive that is already in the cache", async () => {
        const name = `glitter-${OTHER_VERSION}-linux-x64`;
        const archive = createArchive(name, "libraries");
        const folder = join(state.cache, "gtkx/glitter", OTHER_VERSION);
        await state.stopServer();

        await expect(resolveGlitter(OTHER_VERSION, "x64")).rejects.toThrow();
        await expect(resolveGlitter(GLITTER_VERSION, "x64")).rejects.toThrow();

        writeFileSync(join(folder, `${name}.tar.xz`), archive);
        writeFileSync(join(folder, `${name}.tar.xz.sha256`), digest(archive));
        expect(readVersion(await resolveGlitter(OTHER_VERSION, "x64"))).toBe("libraries");
    });

    it("names the archives with which another machine needs no network", async () => {
        const name = `glitter-${OTHER_VERSION}-linux-${process.arch}`;
        const girName = `${name}-gir`;
        const vteName = `${name}-vte`;
        publish(OTHER_VERSION, name, createArchive(name, "libraries"));
        publish(OTHER_VERSION, girName, createArchive(girName, "gir"));
        publish(OTHER_VERSION, vteName, createArchive(vteName, "vte", "NOTICE-vte"));
        const archives = await resolveGlitterArchives(OTHER_VERSION, process.arch, ["Vte-3.91"]);
        await state.stopServer();
        const otherCache = join(state.root, "other-cache");
        vi.stubEnv("XDG_CACHE_HOME", otherCache);

        for (const { url, sha256, cachePath } of archives) {
            const archive = join(otherCache, cachePath);
            mkdirSync(dirname(archive), { recursive: true });
            writeFileSync(archive, served.get(new URL(url).pathname) ?? "");
            writeFileSync(`${archive}.sha256`, sha256);
        }

        expect(readdirSync(await resolveGlitter(OTHER_VERSION, process.arch, ["Vte-3.91"])).toSorted()).toEqual([
            "NOTICE-vte",
            "VERSION",
        ]);
        expect(readVersion(await resolveGlitterGir(OTHER_VERSION))).toBe("gir");
    });

    it("downloads nothing where a tool that unpacks the release is missing", async () => {
        const name = `glitter-${OTHER_VERSION}-linux-x64`;
        publish(OTHER_VERSION, name, createArchive(name, "libraries"));
        const bin = join(state.root, "bin");
        mkdirSync(bin);
        symlinkSync(resolveExecutable("tar"), join(bin, "tar"));
        vi.stubEnv("PATH", bin);

        await expect(resolveGlitter(OTHER_VERSION, "x64")).rejects.toThrow();
        expect(readdirSync(join(state.cache, "gtkx/glitter", OTHER_VERSION))).toEqual([]);
    });

    it("refuses an architecture that the pinned release has no build for", async () => {
        await expect(resolveGlitter(GLITTER_VERSION, "riscv64")).rejects.toThrow();
    });
});
