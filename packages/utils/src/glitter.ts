import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { cachedDigest, cacheDir, type DigestRequest, downloadFile, publishedDigest } from "./download.ts";
import { resolveExecutable } from "./process/index.ts";

/** The release of Glitter that GTKX pins. */
const GLITTER_VERSION = "50.1";

const GLITTER_DIGESTS: Record<string, string> = {
    "linux-arm64": "64b37ef9f1bd2611b642639363d7b1eea7b22f05f592fc591d0dde91bcc9e26a",
    "linux-arm64-gir": "dbd0f52c1a7c7888e8df933ceb4d495617535f7547d2bc0d8a0ffee57867dff4",
    "linux-x64": "28b076c82c74d34d9c9e5818e86847f08c935d5e704ea3381c1cbec585f27997",
    "linux-x64-gir": "874ff8df44d55e89f056c1f9b8cf2febd7e0dc8391cae8ec594ca054110e37be",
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
