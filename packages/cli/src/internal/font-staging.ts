import { lstatSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { RetainedStagingDir } from "./staging-dir.js";
import { parseFontSpecifier } from "../vite-plugins/asset-specifier.js";
import { fontFileName, FONTS_DIR } from "./font-path.js";
import { isLinkedSource, libraryPackages, linkedSourcePackages } from "./linked-packages.js";
import {
    discoverSourceFiles,
    discoverSourceFilesIn,
    importsIn,
    isSourceFileIn,
    sourceLanguage,
} from "./source-imports.js";

type FontStagingStatus = "absent" | "staged" | "unmanaged";
type FontImport = { importer: string; assetSource: string };

type StagedFonts = {
    shareDir: string;
    hasUnstagedImport: (path: string) => boolean;
};

const FONT_QUERY = "?font";
const INSTALLED_PACKAGE_EXCLUDES = ["**/node_modules/**"];

const isRelativeImport = (source: string): boolean => source.startsWith("./") || source.startsWith("../");

const existingPath = (path: string): string | null =>
    lstatSync(path, { throwIfNoEntry: false }) === undefined ? null : path;

const resolveRelativeImport = (importer: string, assetSource: string): string | null =>
    existingPath(resolve(dirname(importer), assetSource));

const resolveAbsoluteImport = (root: string, assetSource: string): string | null =>
    existingPath(assetSource) ?? existingPath(join(root, assetSource));

const resolvePackageImport = (importer: string, assetSource: string): string | null => {
    try {
        return existingPath(createRequire(importer).resolve(assetSource));
    } catch {
        return null;
    }
};

const resolveFontImport = (root: string, { importer, assetSource }: FontImport): string | null => {
    if (isRelativeImport(assetSource)) {
        return resolveRelativeImport(importer, assetSource);
    }

    if (isAbsolute(assetSource)) {
        return resolveAbsoluteImport(root, assetSource);
    }

    return resolvePackageImport(importer, assetSource);
};

const hasFontImportMention = (filePath: string): boolean => {
    if (sourceLanguage(filePath) === undefined) {
        return false;
    }

    try {
        return readFileSync(filePath, "utf8").includes(FONT_QUERY);
    } catch {
        return false;
    }
};

const installedLibraryFiles = (root: string): string[] =>
    libraryPackages(root)
        .filter((directory) => !isLinkedSource(directory))
        .flatMap((directory) => discoverSourceFiles(directory, INSTALLED_PACKAGE_EXCLUDES));

const fontImportsIn = (filePath: string): FontImport[] =>
    hasFontImportMention(filePath)
        ? importsIn(filePath).flatMap(({ importer, source }) => {
              const specifier = parseFontSpecifier(source);

              return specifier === null ? [] : [{ importer, ...specifier }];
          })
        : [];

const stagedPath = (fontsDir: string, sourcePath: string, content: Buffer): string =>
    join(fontsDir, fontFileName(sourcePath, content));

const stageFont = (fontsDir: string, sourcePath: string): void => {
    const target = stagedPath(fontsDir, sourcePath, readFileSync(sourcePath));

    if (existingPath(target) !== null) {
        return;
    }

    symlinkSync(sourcePath, target, "file");
};

const stagedFontsDir = (staging: RetainedStagingDir): string | null => {
    const shareDir = staging.getPath();

    return shareDir === null ? null : join(shareDir, FONTS_DIR);
};

const stagedFontStatus = (staging: RetainedStagingDir, sourcePath: string, content: Buffer): FontStagingStatus => {
    const fontsDir = stagedFontsDir(staging);

    if (fontsDir === null) {
        return "unmanaged";
    }

    return existingPath(stagedPath(fontsDir, sourcePath, content)) === null ? "absent" : "staged";
};

const isUnstagedFont = (fontsDir: string, sourcePath: string): boolean =>
    existingPath(stagedPath(fontsDir, sourcePath, readFileSync(sourcePath))) === null;

const stageProjectFonts = (root: string, staging: RetainedStagingDir): StagedFonts => {
    const sourceDirs = [root, ...linkedSourcePackages(root)];
    const files = [...discoverSourceFilesIn(sourceDirs), ...installedLibraryFiles(root)];
    const imports = new Map(files.map((path) => [path, fontImportsIn(path)]));
    const shareDir = staging.retain();
    const fontsDir = join(shareDir, FONTS_DIR);
    mkdirSync(fontsDir, { recursive: true });

    for (const entry of [...imports.values()].flat()) {
        const sourcePath = resolveFontImport(root, entry);

        if (sourcePath !== null) {
            stageFont(fontsDir, sourcePath);
        }
    }

    return {
        shareDir,
        hasUnstagedImport: (path) => {
            if (sourceDirs.some((dir) => isSourceFileIn(dir, path))) {
                imports.set(path, fontImportsIn(path));
            }

            return [...imports.values()].flat().some((entry) => {
                const sourcePath = resolveFontImport(root, entry);

                return (
                    sourcePath !== null &&
                    [entry.importer, sourcePath].includes(path) &&
                    isUnstagedFont(fontsDir, sourcePath)
                );
            });
        },
    };
};

export { stagedFontStatus, type StagedFonts, stageProjectFonts };
