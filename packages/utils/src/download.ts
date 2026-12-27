import { createHash } from "node:crypto";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { cacheRoot } from "./cache-root.ts";
import { errorMessage } from "./error/index.ts";
import { info, warn } from "./log/index.ts";

/** A SHA-256 digest that a release publishes in a list of checksums. */
type DigestRequest = {
    /** The address of the list. */
    url: string;
    /** The file that keeps the digest once it is read. */
    dest: string;
    /** The file name whose digest is read from the list. */
    assetName: string;
    /** What the release is called in errors. */
    subject: string;
};

type DigestAlgorithm = "sha256" | "sha512";

type DownloadRequest = {
    url: string;
    dest: string;
    label: string;
    digest: string;
    algorithm?: DigestAlgorithm | undefined;
    freshDigest?: (() => Promise<string>) | undefined;
    mode?: number | undefined;
};

const DIGEST_PATTERN: Record<DigestAlgorithm, RegExp> = {
    sha256: /^[\da-f]{64}$/,
    sha512: /^[\da-f]{128}$/,
};

/** Creates a folder under the cache root, if it is missing, and returns its path. */
const cacheDir = (segments: string[]): string => {
    const dir = join(cacheRoot(), ...segments);
    mkdirSync(dir, { recursive: true });

    return dir;
};

const getDigest = (contents: Buffer, algorithm: DigestAlgorithm): string =>
    createHash(algorithm).update(contents).digest("hex");

const assertDigest = (url: string, contents: Buffer, expected: string, algorithm: DigestAlgorithm): void => {
    const actual = getDigest(contents, algorithm);

    if (actual !== expected) {
        throw new Error(`Checksum mismatch for ${url}\n  expected ${expected}\n  received ${actual}`);
    }
};

const fetchBytes = async (url: string): Promise<Buffer> => {
    try {
        const response = await fetch(url);

        if (!response.ok) {
            throw new Error(`HTTP ${String(response.status)} ${response.statusText}`);
        }

        return Buffer.from(await response.arrayBuffer());
    } catch (error) {
        throw new Error(`Cannot download ${url}: ${errorMessage(error)}`, { cause: error });
    }
};

const fetchText = async (url: string): Promise<string> => {
    const bytes = await fetchBytes(url);

    return bytes.toString("utf8");
};

/** Reads a digest that an earlier run kept, or returns undefined when the file is missing or holds no digest. */
const readCachedDigest = (dest: string, algorithm: DigestAlgorithm): string | undefined => {
    try {
        const cached = readFileSync(dest, "utf8").trim();

        return DIGEST_PATTERN[algorithm].test(cached) ? cached : undefined;
    } catch {
        return undefined;
    }
};

/** Writes a file that other processes see either whole or not at all. */
const writeAtomically = (dest: string, contents: Buffer | string, mode?: number): void => {
    const staging = `${dest}.${String(process.pid)}.partial`;
    writeFileSync(staging, contents);

    if (mode !== undefined) {
        chmodSync(staging, mode);
    }

    renameSync(staging, dest);
};

/**
 * Creates the folder `dest` with what `fill` writes into the empty folder it receives. Other processes see `dest` either
 * whole or not at all, and one that creates it at the same time does no harm.
 */
const fillAtomically = (dest: string, fill: (folder: string) => void): void => {
    const staging = mkdtempSync(`${dest}-`);
    const folder = join(staging, basename(dest));

    try {
        mkdirSync(folder);
        fill(folder);
        renameSync(folder, dest);
    } catch (error) {
        const didAnotherProcessFill = existsSync(dest);

        if (!didAnotherProcessFill) {
            throw error;
        }
    } finally {
        rmSync(staging, { recursive: true, force: true });
    }
};

/**
 * Downloads the digest that a release publishes for one of its files, and keeps it in `dest`.
 *
 * @throws If the list of checksums cannot be downloaded or holds no digest for the file.
 */
const publishedDigest = async (request: DigestRequest): Promise<string> => {
    const checksums = await fetchText(request.url);
    const digest = digestFromChecksums(checksums, request.assetName, request.subject);

    if (!DIGEST_PATTERN.sha256.test(digest)) {
        throw new Error(`${request.subject} published a malformed checksum for ${request.assetName}: "${digest}"`);
    }

    writeAtomically(request.dest, digest);

    return digest;
};

/** Returns the digest kept in `dest`, or downloads it with {@link publishedDigest}. */
const cachedDigest = async (request: DigestRequest): Promise<string> => {
    const cached = readCachedDigest(request.dest, "sha256");

    return cached ?? publishedDigest(request);
};

const isCacheUsable = (dest: string, digest: string, algorithm: DigestAlgorithm): boolean => {
    if (!existsSync(dest)) {
        return false;
    }

    if (getDigest(readFileSync(dest), algorithm) === digest) {
        return true;
    }

    warn(`Discarding the cached ${dest}: its checksum no longer matches`);

    return false;
};

/**
 * Downloads a file to `dest`, unless the file there already has the expected digest.
 *
 * @returns The path of the file, `dest`.
 * @throws If the file cannot be downloaded or has another digest.
 */
const downloadFile = async (request: DownloadRequest): Promise<string> => {
    const { url, dest, label, digest, mode } = request;
    const algorithm = request.algorithm ?? "sha256";

    if (isCacheUsable(dest, digest, algorithm)) {
        return dest;
    }

    info(`Downloading ${label}`);
    const expected = request.freshDigest === undefined ? digest : await request.freshDigest();
    const contents = await fetchBytes(url).catch((error: unknown) => {
        throw new Error(`${errorMessage(error)}\n  To work offline, place the file at ${dest}`, { cause: error });
    });
    assertDigest(url, contents, expected, algorithm);
    writeAtomically(dest, contents, mode);

    return dest;
};

const digestFromChecksums = (checksums: string, assetName: string, subject: string): string => {
    const line = checksums.split("\n").find((entry) => entry.trim().endsWith(` ${assetName}`));
    const digest = line?.trim().split(/\s+/, 1)[0];

    if (digest === undefined) {
        throw new Error(`${subject} publishes no checksum for ${assetName}`);
    }

    return digest;
};

export {
    cacheDir,
    cachedDigest,
    type DigestRequest,
    downloadFile,
    fillAtomically,
    publishedDigest,
    readCachedDigest,
    writeAtomically,
};
