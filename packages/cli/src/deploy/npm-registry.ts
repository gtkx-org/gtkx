import { errorMessage, fetchText } from "@gtkx/utils";

type Tarball = { url: string; digest: string };

type TarballRequest = {
    registry: string;
    name: string;
    version: string;
    remedy: string;
};

const DEFAULT_REGISTRY = "https://registry.npmjs.org";
const REQUEST_TIMEOUT = 30_000;
const SRI_PREFIX = "sha512-";

const hexFromIntegrity = (integrity: unknown, subject: string): string => {
    if (typeof integrity !== "string" || !integrity.startsWith(SRI_PREFIX)) {
        throw new Error(`The npm registry publishes no sha512 integrity for ${subject}`);
    }

    return Buffer.from(integrity.slice(SRI_PREFIX.length), "base64").toString("hex");
};

const fetchVersionDocument = async (url: string, subject: string, remedy: string): Promise<Record<string, unknown>> => {
    const contents = await fetchText(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT) }).catch((error: unknown) => {
        throw new Error(`${errorMessage(error)}\n  ${remedy}`, { cause: error });
    });

    const document: unknown = JSON.parse(contents);

    if (typeof document !== "object" || document === null) {
        throw new Error(`The npm registry returned no metadata for ${subject}`);
    }

    return document as Record<string, unknown>;
};

const publishedTarball = async ({ registry, name, version, remedy }: TarballRequest): Promise<Tarball> => {
    const subject = `${name}@${version}`;
    const document = await fetchVersionDocument(`${registry}/${encodeURIComponent(name)}/${version}`, subject, remedy);
    const dist: unknown = document.dist;

    if (typeof dist !== "object" || dist === null) {
        throw new Error(`The npm registry returned no tarball for ${subject}`);
    }

    const entry = dist as Record<string, unknown>;
    const tarball = entry.tarball;

    if (typeof tarball !== "string" || new URL(tarball).origin !== new URL(registry).origin) {
        throw new Error(`The npm registry returned an unusable tarball URL for ${subject}`);
    }

    return { url: tarball, digest: hexFromIntegrity(entry.integrity, subject) };
};

export { DEFAULT_REGISTRY, publishedTarball, type Tarball };
