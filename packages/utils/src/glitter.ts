import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sortStrings } from "./array/index.ts";
import { cacheDir, downloadFile, fillAtomically } from "./download.ts";
import { installedDirectory } from "./installed-directory.ts";
import { type ExternalTool, missingToolLines, resolveExecutable, tryResolveExecutable } from "./process/index.ts";

type GlitterPackage = { dir: string; version: string };

const GLITTER_VERSION = "50.52";

const GLITTER_DIGESTS: Record<string, string> = {
    flatpak: "aaf7536f5eb97ec3ff23a23fb69fa87deb62a3ef44e7351c71bfedfda9397de2",
    "linux-arm64": "d8f94f42b66edad3654d00607ceaa890959107fbd623e9c49f567d28179a0eff",
    "linux-arm64-gir": "552e68c5056c8ce491865667cc1de55fe416ad9bbd1d8d168d1a3348d6c2ac51",
    "linux-arm64-gtksourceview": "8351a6dce6621bad9903c1186ac2ad1c5c6e5799e123f5d6bb14da7632f97127",
    "linux-arm64-libshumate": "f458bd8b068447989e024beb2e5552e2102e17f05a67f8dd8aa7217218fa3a7f",
    "linux-arm64-vte": "668359734881b2118717cb0cb4804fa3d0a1aeb66d11b594fe3e929d5cccf364",
    "linux-x64": "212709aeb24b4b0a5fc1331646e6696c28f75bc27a4eddaa1cfc7df1146366b6",
    "linux-x64-gir": "34a8c06bb1c373224bc44c3b9602028c8b0095980d2ecb7174b28166214cb5fa",
    "linux-x64-gtksourceview": "573d393fd672005df932ac80de3472a7c9bdc75f159ab12b51f0f5cfd0614640",
    "linux-x64-libshumate": "74cb30941c9591cfe7ea4e48033ac35f28d1e79b11b43fb52292695981ef2664",
    "linux-x64-vte": "31f4d0f7ec96085752599de241d4f0291a28c969595bc3b8fec08f8a20acc8d1",
};

const GLITTER_PACKAGE = "@gtkx/glitter";
const GLITTER_RANGE: string = "^50.52.0";

const LIBRARY_ARCHIVES: Record<string, string> = {
    "GtkSource-5": "gtksourceview",
    "Shumate-1.0": "libshumate",
    "Vte-3.91": "vte",
};

const GLITTER_LIBRARIES: string[] = Object.keys(LIBRARY_ARCHIVES);
const RELEASE_URL = `https://github.com/gtkx-org/glitter/releases/download/${GLITTER_VERSION}`;
const GLITTER_SOURCES_URL: string = `${RELEASE_URL}/glitter-${GLITTER_VERSION}-sources.tar`;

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

const unpackedPath = (version: string, platform: string): string =>
    join(cacheDir(["glitter", version]), `glitter-${version}-${platform}`);

const releaseDir = (version: string, arch: string, libraries: string[]): string =>
    unpackedPath(version, [`linux-${arch}`, ...libraryArchivesFor(libraries)].join("-"));

const downloadArchive = (platform: string): Promise<string> => {
    const filename = `glitter-${GLITTER_VERSION}-${platform}.tar.xz`;

    return downloadFile({
        url: `${RELEASE_URL}/${filename}`,
        dest: join(cacheDir(["glitter", GLITTER_VERSION]), filename),
        label: `Glitter ${GLITTER_VERSION} for ${platform}`,
        digest: pinnedDigestFor(platform),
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

const resolveArchives = async (platforms: string[], dest: string): Promise<string> => {
    if (!existsSync(dest)) {
        assertUnpackTools();
        const archives = await Promise.all(platforms.map(downloadArchive));

        fillAtomically(dest, (folder) => {
            for (const archive of archives) {
                execFileSync(resolveExecutable("tar"), ["-xJf", archive, "-C", folder, "--strip-components=1"]);
            }
        });
    }

    return dest;
};

const downloadGlitter = (arch: string, libraries: string[] = []): Promise<string> =>
    resolveArchives(
        [`linux-${arch}`, ...libraryArchivesFor(libraries).map((archive) => `linux-${arch}-${archive}`)],
        releaseDir(GLITTER_VERSION, arch, libraries),
    );

const downloadGlitterGir = (): Promise<string> => {
    const platform = `linux-${process.arch}-gir`;

    return resolveArchives([platform], unpackedPath(GLITTER_VERSION, platform));
};

const downloadGlitterFlatpak = (): Promise<string> =>
    resolveArchives(["flatpak"], unpackedPath(GLITTER_VERSION, "flatpak"));

const readJson = (path: string): Record<string, unknown> =>
    JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

const findGlitterPackage = (root: string): GlitterPackage | null => {
    const dir = installedDirectory(root, GLITTER_PACKAGE);

    return dir === null ? null : { dir, version: String(readJson(join(dir, "package.json")).version) };
};

const glitterPlatformPackage = (arch: string): string => `${GLITTER_PACKAGE}-linux-${arch}-gnu`;

const findGlitterPlatform = (glitter: GlitterPackage, arch: string): string | null =>
    installedDirectory(glitter.dir, glitterPlatformPackage(arch));

const combineGlitter = (platform: string, version: string, arch: string, libraries: string[]): string => {
    const base = join(platform, "base");
    const archives = libraryArchivesFor(libraries).map((archive) => join(platform, archive));

    if (archives.length === 0) {
        return base;
    }

    const dest = releaseDir(version, arch, libraries);

    if (!existsSync(dest)) {
        fillAtomically(dest, (folder) => {
            for (const archive of [base, ...archives]) {
                cpSync(archive, folder, { recursive: true });
            }
        });
    }

    return dest;
};

export {
    combineGlitter,
    downloadGlitter,
    downloadGlitterFlatpak,
    downloadGlitterGir,
    findGlitterPackage,
    findGlitterPlatform,
    GLITTER_LIBRARIES,
    GLITTER_PACKAGE,
    GLITTER_RANGE,
    GLITTER_SOURCES_URL,
    GLITTER_VERSION,
    type GlitterPackage,
    glitterPlatformPackage,
    libraryArchivesFor,
};
