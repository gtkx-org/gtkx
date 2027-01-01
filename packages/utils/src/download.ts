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
import { setGlobalProxyFromEnv } from "node:http";
import { basename, join } from "node:path";
import { cacheRoot } from "./cache-root.ts";
import { errorMessage, normalizeError } from "./error/index.ts";
import { info, warn } from "./log/index.ts";

type DigestRequest = {
    url: string;
    dest: string;
    assetName: string;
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

const fetchThroughProxy = (url: string, init?: RequestInit): Promise<Response> => {
    const restore = setGlobalProxyFromEnv();

    try {
        return fetch(url, init);
    } finally {
        restore();
    }
};

const failureReason = ({ cause, message }: Error): string => {
    if (cause === undefined) {
        return message;
    }

    const causes: unknown[] = cause instanceof AggregateError ? cause.errors : [cause];

    return `${message}: ${causes.map(errorMessage).join(", ")}`;
};

const fetchBytes = async (url: string, init?: RequestInit): Promise<Buffer> => {
    try {
        const response = await fetchThroughProxy(url, init);

        if (!response.ok) {
            throw new Error(`HTTP ${String(response.status)} ${response.statusText}`);
        }

        return Buffer.from(await response.arrayBuffer());
    } catch (error) {
        throw new Error(`Cannot download ${url}: ${failureReason(normalizeError(error))}`, { cause: error });
    }
};

const fetchText = async (url: string, init?: RequestInit): Promise<string> => {
    const bytes = await fetchBytes(url, init);

    return bytes.toString("utf8");
};

const readCachedDigest = (dest: string, algorithm: DigestAlgorithm): string | undefined => {
    try {
        const cached = readFileSync(dest, "utf8").trim();

        return DIGEST_PATTERN[algorithm].test(cached) ? cached : undefined;
    } catch {
        return undefined;
    }
};

const writeAtomically = (dest: string, contents: Buffer | string, mode?: number): void => {
    const staging = `${dest}.${String(process.pid)}.partial`;
    writeFileSync(staging, contents);

    if (mode !== undefined) {
        chmodSync(staging, mode);
    }

    renameSync(staging, dest);
};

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

const publishedDigest = async (request: DigestRequest): Promise<string> => {
    const checksums = await fetchText(request.url);
    const digest = digestFromChecksums(checksums, request.assetName, request.subject);

    if (!DIGEST_PATTERN.sha256.test(digest)) {
        throw new Error(`${request.subject} published a malformed checksum for ${request.assetName}: "${digest}"`);
    }

    writeAtomically(request.dest, digest);

    return digest;
};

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
    fetchText,
    fillAtomically,
    publishedDigest,
    readCachedDigest,
    writeAtomically,
};
