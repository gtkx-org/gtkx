import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sortStrings } from "./array/index.ts";
import { cacheDir, downloadFile, fillAtomically } from "./download.ts";
import { installedDirectory } from "./installed-directory.ts";
import { type ExternalTool, missingToolLines, resolveExecutable, tryResolveExecutable } from "./process/index.ts";

type GlitterPackage = { dir: string; version: string };

const GLITTER_VERSION = "50.45";

const GLITTER_DIGESTS: Record<string, string> = {
    flatpak: "6c329fd7cd2f33ae18bf8dbc01ff75ba1aa6163b0e586bfc53a70f4d729904cd",
    "linux-arm64": "1f009e46352d4b6d0220170d9cefd6726e4300fe8b7011896ed992c620617e27",
    "linux-arm64-gir": "8effa37a82a9bac7c71497bc4bf71e0fd0d80309b199f17366e71d1979b734c0",
    "linux-arm64-gtksourceview": "cf0f37191a22b3c5197328a6316bbf6af4e1cf63df6f08539561aef8eeeb1a3f",
    "linux-arm64-libshumate": "0c3e5ae834ec7d0d8c2fc04980ef1358b8e90e1fc106d17466439f4bc172a327",
    "linux-arm64-vte": "908f59fe96c2bec7f1c3ce59e1ef89f07c9ca976b07711b5676bf5409459c477",
    "linux-x64": "9f0558bc3320a4df8e52b957d35d44f68b027bee8b2b15947b9e2e22bf23f7cf",
    "linux-x64-gir": "1c7b0bf435282f91933ecff85302c77ed9b34c617a923127a1775f91dec86e00",
    "linux-x64-gtksourceview": "97a2a088bc65a8d2422aa0548b9ca3915ffafa79884fb77ae5b2dcf4830fddf2",
    "linux-x64-libshumate": "56b246bad9ac0585aa544005ef2ff27cb7e321954b903e5cac043c9bf1932472",
    "linux-x64-vte": "c9b15e4caa41c7601eaca496241563020d61498ee2ad4b013ef81f2c5a9e0052",
};

const GLITTER_PACKAGE = "@gtkx/glitter";
const GLITTER_RANGE: string = "^50.45.0";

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
