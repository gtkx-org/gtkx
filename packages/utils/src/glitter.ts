import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { sortStrings } from "./array/index.ts";
import { cachedDigest, cacheDir, type DigestRequest, downloadFile, publishedDigest } from "./download.ts";
import { type ExternalTool, missingToolLines, resolveExecutable, tryResolveExecutable } from "./process/index.ts";

/** The release of Glitter that GTKX pins. */
const GLITTER_VERSION = "50.33";

const GLITTER_DIGESTS: Record<string, string> = {
    flatpak: "6be5c594d6cae1b9de885bc9207dcdaf17c77391b19cef54aba50d88e25802a1",
    "linux-arm64": "cd738821e3c73f32d2ef250bff955e2a99849be115e85a087e5d21c3791887c6",
    "linux-arm64-gir": "525e757e73c10485dbe31339fa7d7a8f9dc9a6c6635e80652dfc8621fa1919f1",
    "linux-arm64-gtksourceview": "30dc12784fc0a1e43c56871c6f5efd617cfa0a38f1be7fa33f9e9d7d88027928",
    "linux-arm64-libshumate": "55d0a964cddde16914b62cbd4793e289b3f5d031738bc605c68617b9c8acc091",
    "linux-arm64-vte": "dc3846b2ed08ede25de3873993ff88afc74c3c56f2497fae228ad2c167d9f368",
    "linux-x64": "af4a058466392aad7bc10e40f14820cd92866d5f5b4ad25292f5449d98d18259",
    "linux-x64-gir": "8f55a287a60f5ab2762964b8f24e6bc59a210957ab701e641edd6df485d8900f",
    "linux-x64-gtksourceview": "c3674d8045be50dec8be5a855f2b28f6ab0fc8cf39ca1e1b8fe475f09bf362ba",
    "linux-x64-libshumate": "4e660bb2c597eb80daa5c4eae288a392c1cdfbba70ce8274ea56554d5d67e877",
    "linux-x64-vte": "1000703b704c79bbaa2c7e7c2ec3428d76e0cc005d0bde10005162eafdbff117",
};

/** The GIR libraries that a release has in archives of their own, each with the name at the end of its archive's. */
const LIBRARY_ARCHIVES: Record<string, string> = {
    "GtkSource-5": "gtksourceview",
    "Shumate-1.0": "libshumate",
    "Vte-3.91": "vte",
};

/** The GIR libraries that Glitter has besides those of GTK and libadwaita, for a project that uses them. */
const GLITTER_LIBRARIES: string[] = Object.keys(LIBRARY_ARCHIVES);

const RELEASES_URL = "https://github.com/gtkx-org/glitter/releases/download";

const UNPACK_TOOLS: ExternalTool[] = [
    { command: "tar", purpose: "unpacks the archive" },
    { command: "xz", purpose: "decompresses the archive" },
];

const pinnedDigestFor = (platform: string): string => {
    const digest = GLITTER_DIGESTS[platform];

    if (digest === undefined) {
        throw new Error(`Glitter ${GLITTER_VERSION} has no build for ${platform}`);
    }

    return digest;
};

/**
 * Lists the archives of their own that a release has for `libraries`, each by the end of its name, such as `vte` for
 * `Vte-3.91`. In a source Flatpak, the file of the same name builds the library.
 */
const libraryArchivesFor = (libraries: string[]): string[] =>
    sortStrings(new Set(libraries.flatMap((library) => LIBRARY_ARCHIVES[library] ?? [])));

const platformsFor = (arch: string, libraries: string[]): string[] => [
    `linux-${arch}`,
    ...libraryArchivesFor(libraries).map((archive) => `linux-${arch}-${archive}`),
];

const releaseUrl = (version: string, assetName: string): string => `${RELEASES_URL}/${version}/${assetName}`;

const unpackedPath = (version: string, platform: string): string =>
    join(cacheDir(["glitter", version]), `glitter-${version}-${platform}`);

const digestRequest = (version: string, archive: string): DigestRequest => {
    const assetName = basename(archive);

    return {
        url: `${releaseUrl(version, assetName)}.sha256`,
        dest: `${archive}.sha256`,
        assetName,
        subject: `Glitter ${version}`,
    };
};

const downloadArchive = async (version: string, platform: string, dest: string): Promise<string> => {
    const request = digestRequest(version, dest);
    const isPinned = version === GLITTER_VERSION;

    return downloadFile({
        url: releaseUrl(version, basename(dest)),
        dest,
        label: `Glitter ${version} for ${platform}`,
        digest: isPinned ? pinnedDigestFor(platform) : await cachedDigest(request),
        freshDigest: isPinned ? undefined : () => publishedDigest(request),
    });
};

const assertUnpackTools = (): void => {
    const missing = UNPACK_TOOLS.filter(({ command }) => tryResolveExecutable(command) === undefined);

    if (missing.length > 0) {
        throw new Error(
            ["GTKX cannot unpack Glitter without these tools:", "", ...missingToolLines(missing)].join("\n"),
        );
    }
};

const unpackArchives = (archives: string[], dest: string): void => {
    const staging = mkdtempSync(`${dest}-`);
    const folder = join(staging, basename(dest));

    try {
        mkdirSync(folder);

        for (const archive of archives) {
            execFileSync(resolveExecutable("tar"), ["-xJf", archive, "-C", folder, "--strip-components=1"]);
        }

        renameSync(folder, dest);
    } catch (error) {
        const didAnotherProcessUnpack = existsSync(dest);

        if (!didAnotherProcessUnpack) {
            throw error;
        }
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
};

const resolveArchives = async (version: string, platforms: string[], name: string): Promise<string> => {
    const unpacked = unpackedPath(version, name);

    if (!existsSync(unpacked)) {
        assertUnpackTools();
        const archives = platforms.map((platform) =>
            downloadArchive(version, platform, `${unpackedPath(version, platform)}.tar.xz`),
        );
        unpackArchives(await Promise.all(archives), unpacked);
    }

    return unpacked;
};

/**
 * Finds a release of Glitter, GTKX's own build of GTK and libadwaita, for one architecture. The first call downloads
 * it into the cache, and later ones need no network. The download is checked against the digest that GTKX pins, or for
 * a release other than {@link GLITTER_VERSION} against the one that the release publishes.
 *
 * Processes load every library that the folder holds, so each set of libraries has a folder of its own.
 *
 * @param version - The release, such as {@link GLITTER_VERSION}.
 * @param arch - The architecture as Node.js names it, `x64` or `arm64`.
 * @param libraries - The GIR libraries that a project uses. The folder also holds those that {@link GLITTER_LIBRARIES}
 * names, with their GIR files in `share/gir-1.0`.
 * @returns The folder that holds `glitter.node`, `depends.json` and the libraries in `lib`.
 * @throws If the release cannot be downloaded, has another digest, or has no build for the architecture, or if `tar` or
 * `xz` is not installed.
 */
const resolveGlitter = (version: string, arch: string, libraries: string[] = []): Promise<string> =>
    resolveArchives(
        version,
        platformsFor(arch, libraries),
        [`linux-${arch}`, ...libraryArchivesFor(libraries)].join("-"),
    );

/**
 * Finds the GIR files of GTK, libadwaita and the libraries they need in a release of Glitter for the architecture of
 * this machine, as {@link resolveGlitter} finds the libraries.
 *
 * @param version - The release, such as {@link GLITTER_VERSION}.
 * @returns The folder that holds the GIR files.
 * @throws If the release cannot be downloaded, has another digest, or has no build for the architecture, or if `tar` or
 * `xz` is not installed.
 */
const resolveGlitterGir = (version: string): Promise<string> => {
    const platform = `linux-${process.arch}-gir`;

    return resolveArchives(version, [platform], platform);
};

/**
 * Finds the modules of a Flatpak manifest that build a release of Glitter from source, as {@link resolveGlitter} finds
 * its libraries.
 *
 * @param version - The release, such as {@link GLITTER_VERSION}.
 * @returns The folder that holds the patches and the files a manifest includes: `glitter.json`, which builds GTK,
 * libadwaita and Pango, `gtksourceview.json`, `vte.json`, `libshumate.json`, and `gir.json`, which builds the GIR files
 * of GLib that codegen reads and the installed app does not need.
 * @throws If the release cannot be downloaded or has another digest, or if `tar` or `xz` is not installed.
 */
const resolveGlitterFlatpak = (version: string): Promise<string> => resolveArchives(version, ["flatpak"], "flatpak");

/** The address of the sources of a release of Glitter, with its patches and the scripts that build it. */
const glitterSourcesUrl = (version: string): string => releaseUrl(version, `glitter-${version}-sources.tar`);

export {
    GLITTER_LIBRARIES,
    GLITTER_VERSION,
    glitterSourcesUrl,
    libraryArchivesFor,
    resolveGlitter,
    resolveGlitterFlatpak,
    resolveGlitterGir,
};
