import { installedDirectory, isGtkxPackage } from "@gtkx/utils";
import { existsSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import {
    type DependencyField,
    dependencyNames,
    type Manifest,
    manifestPath,
    readManifest,
} from "../upgrade/manifest.js";

const PROJECT_FIELDS: readonly DependencyField[] = ["dependencies", "devDependencies", "optionalDependencies"];
const PACKAGE_FIELDS: readonly DependencyField[] = ["dependencies", "optionalDependencies", "peerDependencies"];
const ALL_FIELDS: readonly DependencyField[] = [...PROJECT_FIELDS, "peerDependencies"];
const APPLICATION_SOURCE_DEPENDENCIES: readonly string[] = ["@gtkx/i18n", "@gtkx/react"];

const isLinkedSource = (directory: string): boolean => !directory.split(sep).includes("node_modules");

const linkedSourcePackages = (root: string): string[] => {
    const project = realpathSync(root);
    const sources: Set<string> = new Set([project]);

    const visit = (directory: string, manifest: Manifest, fields: readonly DependencyField[]): void => {
        for (const name of dependencyNames(manifest, fields)) {
            const linked = isGtkxPackage(name) ? null : installedDirectory(directory, name);

            if (linked !== null && isLinkedSource(linked) && !sources.has(linked)) {
                sources.add(linked);
                visit(linked, readManifest(linked), PACKAGE_FIELDS);
            }
        }
    };

    if (existsSync(manifestPath(project))) {
        visit(project, readManifest(project), PROJECT_FIELDS);
    }

    sources.delete(project);

    return [...sources];
};

const usesApplicationSources = (manifest: Manifest): boolean =>
    ALL_FIELDS.some((field) => APPLICATION_SOURCE_DEPENDENCIES.some((name) => manifest[field]?.[name] !== undefined));

const applicationSourcePackages = (root: string): string[] =>
    linkedSourcePackages(root).filter((directory) => usesApplicationSources(readManifest(directory)));

const libraryPackages = (root: string): string[] => {
    const project = realpathSync(root);
    const found: Set<string> = new Set([project]);

    let level: [string, readonly DependencyField[]][] = existsSync(manifestPath(project))
        ? [[project, PROJECT_FIELDS]]
        : [];

    while (level.length > 0) {
        const next: [string, readonly DependencyField[]][] = [];

        for (const [directory, fields] of level) {
            const manifest = readManifest(directory);

            for (const name of dependencyNames(manifest, fields)) {
                const library = isGtkxPackage(name) ? null : installedDirectory(directory, name);

                if (library !== null && !found.has(library) && usesApplicationSources(readManifest(library))) {
                    found.add(library);
                    next.push([library, PACKAGE_FIELDS]);
                }
            }
        }

        level = next;
    }

    found.delete(project);

    return [...found];
};

export {
    ALL_FIELDS,
    applicationSourcePackages,
    isLinkedSource,
    libraryPackages,
    linkedSourcePackages,
    PACKAGE_FIELDS,
    PROJECT_FIELDS,
};
