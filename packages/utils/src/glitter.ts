import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { cachedDigest, cacheDir, type DigestRequest, downloadFile, publishedDigest } from "./download.ts";
import { resolveExecutable } from "./process/index.ts";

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

const downloadArchive = async (version: string, platform: string, dest: string): Promise<string> => {
    const assetName = basename(dest);
    const url = `${RELEASES_URL}/${version}/${assetName}`;
    const subject = `Glitter ${version}`;
    const label = `${subject} for ${platform}`;

    if (version === GLITTER_VERSION) {
        return downloadFile({ url, dest, label, digest: pinnedDigestFor(platform) });
    }

    const request: DigestRequest = { url: `${url}.sha256`, dest: `${dest}.sha256`, assetName, subject };

    return downloadFile({
        url,
        dest,
        label,
        digest: await cachedDigest(request),
        freshDigest: () => publishedDigest(request),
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
    const unpacked = join(cacheDir(["glitter", version]), `glitter-${version}-${platform}`);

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

export { GLITTER_VERSION, resolveGlitter, resolveGlitterGir };
