import { isGtkxPackage } from "@gtkx/utils";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { satisfies } from "semver";
import { parse } from "yaml";
import { z } from "zod";
import type { Installer } from "./package-manager.js";
import type { Workspace } from "./workspace.js";
import { PROJECT_FIELDS } from "../internal/linked-packages.js";
import { dependencyNames, manifestPath, readManifest } from "./manifest.js";
import { libraryGtkxPackages } from "./version-skew.js";

type LibraryPin = { directory: string; field: "devDependencies" | "resolutions"; names: string[] };

const VersionsSchema = z.record(z.string(), z.string()).optional();
const PinnedManifestSchema = z.looseObject({ devDependencies: VersionsSchema, resolutions: VersionsSchema });
const YarnLockfileSchema = z.record(z.string(), z.looseObject({ version: z.union([z.string(), z.number()]) }));
const YARN_DESCRIPTOR = /^(?<name>@?[^@]+)@npm:(?<range>.+)$/;

const unlistedLibraryPackages = (directory: string): string[] => {
    const listed = dependencyNames(readManifest(directory), PROJECT_FIELDS);

    return libraryGtkxPackages(directory).filter((name) => !listed.includes(name));
};

const findLibraryPins = ({ root, members }: Workspace, { name, isYarnClassic }: Installer): LibraryPin[] => {
    if (name === "yarn" && !isYarnClassic) {
        return [];
    }

    const pins: LibraryPin[] = isYarnClassic
        ? [{ directory: root, field: "resolutions", names: [...new Set(members.flatMap(libraryGtkxPackages))] }]
        : members.map((directory) => ({
              directory,
              field: "devDependencies",
              names: unlistedLibraryPackages(directory),
          }));

    return pins.filter(({ names }) => names.length > 0);
};

const pinLibraryPackages = (pins: LibraryPin[], version: string): (() => void) => {
    const manifests = pins.map(({ directory, field, names }) => {
        const file = manifestPath(directory);
        const text = readFileSync(file, "utf8");
        const manifest = PinnedManifestSchema.parse(JSON.parse(text));
        const versions = { ...Object.fromEntries(names.map((name) => [name, version])), ...manifest[field] };
        writeFileSync(file, JSON.stringify({ ...manifest, [field]: versions }));

        return { file, text };
    });

    return () => {
        for (const { file, text } of manifests) {
            writeFileSync(file, text);
        }
    };
};

const staleYarnDescriptors = (root: string, version: string): string[] =>
    Object.entries(YarnLockfileSchema.parse(parse(readFileSync(join(root, "yarn.lock"), "utf8"))))
        .filter(([, locked]) => locked.version !== version)
        .flatMap(([descriptors]) => descriptors.split(", "))
        .filter((descriptor) => {
            const { name = "", range = "" } = YARN_DESCRIPTOR.exec(descriptor)?.groups ?? {};

            return isGtkxPackage(name) && satisfies(version, range, { includePrerelease: true });
        });

export { findLibraryPins, pinLibraryPackages, staleYarnDescriptors };
