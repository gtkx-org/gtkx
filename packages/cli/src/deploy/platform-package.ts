import { cacheDir, downloadFile, fillAtomically, readCachedDigest, writeAtomically } from "@gtkx/utils";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { runCliTool } from "../internal/run-cli-tool.js";
import { DEFAULT_REGISTRY, publishedTarball, type Tarball } from "./npm-registry.js";

/** A package that npm installs only on the architecture it is for, and the folder of the cache that keeps it. */
type PlatformPackage = { name: string; version: string; cache: string };

const withoutTrailingSlash = (value: string): string => {
    let end = value.length;

    while (end > 0 && value[end - 1] === "/") {
        end -= 1;
    }

    return value.slice(0, end);
};

const registryUrl = (): string => {
    const configured = process.env.npm_config_registry;

    return withoutTrailingSlash(configured !== undefined && configured.length > 0 ? configured : DEFAULT_REGISTRY);
};

const tarballFor = async ({ name, version }: PlatformPackage, archive: string): Promise<Tarball> => {
    const registry = registryUrl();
    const digestPath = `${archive}.sha512`;
    const cached = readCachedDigest(digestPath, "sha512");

    if (cached !== undefined) {
        return { url: `${registry}/${name}/-/${basename(archive)}`, digest: cached };
    }

    const published = await publishedTarball({
        registry,
        name,
        version,
        remedy: `Install ${name}@${version} directly, or drop that architecture from --arch.`,
    });
    writeAtomically(digestPath, published.digest);

    return published;
};

/**
 * Downloads a package for another architecture than this machine's, which the package manager does not install, from the
 * npm registry into the cache.
 *
 * @returns The folder that holds the files of the package.
 * @throws If the registry does not have the package, or its tarball has another digest than the registry publishes.
 */
const downloadPlatformPackage = async (request: PlatformPackage): Promise<string> => {
    const { name, version, cache } = request;
    const dir = join(cacheDir([cache]), `${basename(name)}-${version}`);

    if (!existsSync(dir)) {
        const archive = `${dir}.tgz`;
        const { url, digest } = await tarballFor(request, archive);

        await downloadFile({ url, dest: archive, label: `${name} ${version}`, digest, algorithm: "sha512" });
        fillAtomically(dir, (folder) => {
            runCliTool({ tool: "tar", args: ["-xzf", archive, "-C", folder, "--strip-components=1"], target: name });
        });
    }

    return dir;
};

export { downloadPlatformPackage };
