import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { sortStrings } from "./array/index.ts";
import { cacheRoot } from "./cache-root.ts";
import { cachedDigest, cacheDir, type DigestRequest, downloadFile, publishedDigest } from "./download.ts";
import { type ExternalTool, missingToolLines, resolveExecutable, tryResolveExecutable } from "./process/index.ts";

/** One archive of a Glitter release, for a build that has no network access and must be given it. */
type GlitterArchive = {
    /** The address that the release publishes the archive at. */
    url: string;
    /** The SHA-256 digest of the archive. */
    sha256: string;
    /**
     * Where {@link resolveGlitter} and {@link resolveGlitterGir} find the archive, relative to the user's cache folder.
     * For a release other than {@link GLITTER_VERSION}, a file beside it with `.sha256` added to its name must hold the
     * digest.
     */
    cachePath: string;
};

/** The release of Glitter that GTKX pins. */
const GLITTER_VERSION = "50.30";

const GLITTER_DIGESTS: Record<string, string> = {
    "linux-arm64": "b0f87c1a832af7b0e4c16f28c9f63f6c6ec5b8b368a3c21f72efcd52c27978cb",
    "linux-arm64-gir": "032713ea27c26e53bd834ee12c8b12f28e201d8b369e5886b83a4d5fdfc3ec98",
    "linux-arm64-gtksourceview": "06aa025140915f3576b8b99e4b339b80f9cac8fb117b65acb12319d96cc7b48e",
    "linux-arm64-libshumate": "e419543d374a82772965b669e99fda76e605b2b9f1b14cb7266ec4ac320d3e38",
    "linux-arm64-vte": "5d34da49f93ea17ffb32e3fa2965ac9870518387c738a5520ec21011dd806844",
    "linux-x64": "bf088d119af5d21a58f14594508b2931638537e14a762f91e4c3406231eee694",
    "linux-x64-gir": "5ecf738c0e2ae2dfe16cb06bf6f1ad429f21f0c0b4d46346b3e70a7937be5c32",
    "linux-x64-gtksourceview": "5ff058a99722971154c979c68352916c00aa97e8e1069af9f6723a4c73e027ed",
    "linux-x64-libshumate": "a1cd90c43bfafd21bd1c956aee0bffbbfa07d4c023b099b7dccdbfab56e9473d",
    "linux-x64-vte": "135a87278ac0fd6c2014a4ed4026b703598ba14c68a651b40149073454943096",
};

/** The GIR libraries that a release has in archives of their own, each with the name at the end of its archive's. */
const LIBRARY_ARCHIVES: Record<string, string> = {
    "GtkSource-5": "gtksourceview",
    "Shumate-1.0": "libshumate",
    "Vte-3.91": "vte",
};

/** The GIR libraries that Glitter has besides those of GTK and libadwaita, for a project that lists them. */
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

const describeArchive = async (version: string, platform: string): Promise<GlitterArchive> => {
    const archive = `${unpackedPath(version, platform)}.tar.xz`;

    return {
        url: releaseUrl(version, basename(archive)),
        sha256:
            version === GLITTER_VERSION
                ? pinnedDigestFor(platform)
                : await cachedDigest(digestRequest(version, archive)),
        cachePath: relative(dirname(cacheRoot()), archive),
    };
};

const downloadArchive = async (version: string, platform: string, dest: string): Promise<string> => {
    const { url, sha256 } = await describeArchive(version, platform);

    return downloadFile({
        url,
        dest,
        label: `Glitter ${version} for ${platform}`,
        digest: sha256,
        freshDigest: version === GLITTER_VERSION ? undefined : () => publishedDigest(digestRequest(version, dest)),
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
 * @param libraries - The GIR libraries that a project lists. The folder also holds those that {@link GLITTER_LIBRARIES}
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
 * Finds the archives with which {@link resolveGlitter} and {@link resolveGlitterGir} need no network on a machine of one
 * architecture. It downloads at most their digests.
 *
 * @param version - The release, such as {@link GLITTER_VERSION}.
 * @param arch - The architecture as Node.js names it, `x64` or `arm64`.
 * @param libraries - The GIR libraries that the project lists.
 * @throws If the digest of an archive cannot be downloaded, or the release has no build for the architecture.
 */
const resolveGlitterArchives = (version: string, arch: string, libraries: string[] = []): Promise<GlitterArchive[]> =>
    Promise.all(
        [...platformsFor(arch, libraries), `linux-${arch}-gir`].map((platform) => describeArchive(version, platform)),
    );

/** The address of the sources of a release of Glitter, with its patches and the scripts that build it. */
const glitterSourcesUrl = (version: string): string => releaseUrl(version, `glitter-${version}-sources.tar`);

export {
    GLITTER_LIBRARIES,
    GLITTER_VERSION,
    type GlitterArchive,
    glitterSourcesUrl,
    resolveGlitter,
    resolveGlitterArchives,
    resolveGlitterGir,
};
