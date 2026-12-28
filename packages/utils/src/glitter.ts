import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sortStrings } from "./array/index.ts";
import { cacheDir, downloadFile, fillAtomically } from "./download.ts";
import { installedDirectory } from "./installed-directory.ts";
import { type ExternalTool, missingToolLines, resolveExecutable, tryResolveExecutable } from "./process/index.ts";

type GlitterPackage = { dir: string; version: string };

const GLITTER_VERSION = "50.37";

const GLITTER_DIGESTS: Record<string, string> = {
    flatpak: "89364a273d61cd4732082643f23abdbe0a02004c50fa7641207f181e2ab5327b",
    "linux-arm64": "37ed7144b4d60d77f2aaa51557cc3ea67864e4765548a74e332e7abce57f87dd",
    "linux-arm64-gir": "e965e54b42a66190b795944b5789135b2c871942cee262aac2e90b828310e1bf",
    "linux-arm64-gtksourceview": "7eef9a97c9b079516b0fb4b2c804553ca7a1e1d1b8243759773a31cd0fd4ce31",
    "linux-arm64-libshumate": "35e6ac34f3f3a34c166cba7096ed0ff004fe3b281ac54534d09a1e938eb2411f",
    "linux-arm64-vte": "a12bf5e9591cb868b85e7e5baad937bd31366763f3ca6b5e1685547b3969420d",
    "linux-x64": "6eb86f8a9837f0d5c93d534665a9d226b505d1f17f9e1c01ba70b00ef8091474",
    "linux-x64-gir": "cffb39d4a7a58d497c1443019850765176e942d7190cd14623a9a83240fe7cac",
    "linux-x64-gtksourceview": "a05945817c485cc58c687fb5884404d9cd86d14aa5542e41bd85a04112fb1e46",
    "linux-x64-libshumate": "ddab4c4ccae1eda7744a710a9246e5e6e9104a31a2a461a8c584f9ceb9dcf3b8",
    "linux-x64-vte": "9c8155b5701d316af82b891c690d2db0f05467ef445f770adf1f4f927b590b30",
};

const GLITTER_PACKAGE = "@gtkx/glitter";

const GLITTER_RANGE: string = "^50.38.0";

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
