import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sortStrings } from "./array/index.ts";
import { cacheDir, downloadFile, fillAtomically } from "./download.ts";
import { installedDirectory } from "./installed-directory.ts";
import { type ExternalTool, missingToolLines, resolveExecutable, tryResolveExecutable } from "./process/index.ts";

type GlitterPackage = { dir: string; version: string };

const GLITTER_VERSION = "50.49";

const GLITTER_DIGESTS: Record<string, string> = {
    flatpak: "f8e712c17a75868bc3852fc6b4b58d063ab5117cc7932a37992b80ec033b0602",
    "linux-arm64": "15a06587b28e32ce790387cb31f826dbd9990bbe2b6cee9d1c13b0b136fa1a0e",
    "linux-arm64-gir": "5518bcd3cef90ac603483d1b58be97a6256fd08ebd43e8b0ad6277052cfd4e5d",
    "linux-arm64-gtksourceview": "e56f50402fc95447457656c6c2b06b37ef9bf4617b36c92ce38a6253573ccc6f",
    "linux-arm64-libshumate": "81b4e16b425357480e4d5e93efb0eed79aa7026f03ef269010d665fdd31fc2dd",
    "linux-arm64-vte": "3979e56e4786bddbc6746a606b629eb8334f3c083e6afe45e8bb4fa3119c9a4a",
    "linux-x64": "21ec250cb671c42595d52004f9f56825e5a8a7c7fd95355adb8febc0e340c8ca",
    "linux-x64-gir": "03d743682a59de9602d649bd063e70ebb9e913d20fe5cf951f276cd40432aa97",
    "linux-x64-gtksourceview": "9236d487de4c2a847158dcf0a1407b0133de24cb7f72411a9ecdb37d42fe8533",
    "linux-x64-libshumate": "d98278b94aa4e88e5a5585b6b23bf044cec940573c961d5fdab1ea660cd55a14",
    "linux-x64-vte": "4bf729e08f9ccd4022ca17f25d572cc1dac7432a439c4563dd24d7276f572fcd",
};

const GLITTER_PACKAGE = "@gtkx/glitter";
const GLITTER_RANGE: string = "^50.49.0";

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
