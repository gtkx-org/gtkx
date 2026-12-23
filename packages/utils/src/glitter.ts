import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { cacheRoot } from "./cache-root.ts";
import { cachedDigest, cacheDir, type DigestRequest, downloadFile, publishedDigest } from "./download.ts";
import { resolveExecutable } from "./process/index.ts";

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
const GLITTER_VERSION = "50.6";

const GLITTER_DIGESTS: Record<string, string> = {
    "linux-arm64": "eab9fd9118c8f207578c6c52f07d5586ce73567940bec2a55c3403864bb29049",
    "linux-arm64-gir": "5474869f5157e138a639d55f2c842b4fd0efdf5edcb6e1195ad20a9e06221e89",
    "linux-x64": "47aa31b43f683be768d7c30e211dc2c8a780ef738644bc6129936189746d348b",
    "linux-x64-gir": "4560df4f5c42c81e3e71531ee73f853a28a2c340e269fbf2dd1b11f2791800a3",
};

const RELEASES_URL = "https://github.com/gtkx-org/glitter/releases/download";

const pinnedDigestFor = (platform: string): string => {
    const digest = GLITTER_DIGESTS[platform];

    if (digest === undefined) {
        throw new Error(`Glitter ${GLITTER_VERSION} has no build for ${platform}`);
    }

    return digest;
};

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

const unpackArchive = (archive: string, dest: string): void => {
    const staging = mkdtempSync(`${dest}-`);

    try {
        execFileSync(resolveExecutable("tar"), ["-xJf", archive, "-C", staging]);
        renameSync(join(staging, basename(dest)), dest);
    } catch (error) {
        const didAnotherProcessUnpack = existsSync(dest);

        if (!didAnotherProcessUnpack) {
            throw error;
        }
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
};

const resolveArchive = async (version: string, platform: string): Promise<string> => {
    const unpacked = unpackedPath(version, platform);

    if (!existsSync(unpacked)) {
        unpackArchive(await downloadArchive(version, platform, `${unpacked}.tar.xz`), unpacked);
    }

    return unpacked;
};

/**
 * Finds a release of Glitter, GTKX's own build of GTK and libadwaita, for one architecture. The first call downloads
 * it into the cache, and later ones need no network. The download is checked against the digest that GTKX pins, or for
 * a release other than {@link GLITTER_VERSION} against the one that the release publishes.
 *
 * @param version - The release, such as {@link GLITTER_VERSION}.
 * @param arch - The architecture as Node.js names it, `x64` or `arm64`.
 * @returns The folder that holds `glitter.node`, `depends.json` and the libraries in `lib`.
 * @throws If the release cannot be downloaded, has another digest, or has no build for the architecture.
 */
const resolveGlitter = (version: string, arch: string): Promise<string> => resolveArchive(version, `linux-${arch}`);

/**
 * Finds the GIR files of a release of Glitter for the architecture of this machine, as {@link resolveGlitter} finds
 * its libraries.
 *
 * @param version - The release, such as {@link GLITTER_VERSION}.
 * @returns The folder that holds the GIR files.
 * @throws If the release cannot be downloaded, has another digest, or has no build for the architecture.
 */
const resolveGlitterGir = (version: string): Promise<string> => resolveArchive(version, `linux-${process.arch}-gir`);

/**
 * Finds the archives with which {@link resolveGlitter} and {@link resolveGlitterGir} need no network on a machine of one
 * architecture. It downloads at most their digests.
 *
 * @param version - The release, such as {@link GLITTER_VERSION}.
 * @param arch - The architecture as Node.js names it, `x64` or `arm64`.
 * @throws If the digest of an archive cannot be downloaded, or the release has no build for the architecture.
 */
const resolveGlitterArchives = (version: string, arch: string): Promise<GlitterArchive[]> =>
    Promise.all([`linux-${arch}`, `linux-${arch}-gir`].map((platform) => describeArchive(version, platform)));

/** The address of the sources of a release of Glitter, with its patches and the scripts that build it. */
const glitterSourcesUrl = (version: string): string => releaseUrl(version, `glitter-${version}-sources.tar`);

export {
    GLITTER_VERSION,
    type GlitterArchive,
    glitterSourcesUrl,
    resolveGlitter,
    resolveGlitterArchives,
    resolveGlitterGir,
};
