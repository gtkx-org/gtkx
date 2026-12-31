import type { ArgsDef, CommandDef } from "citty";
import { installedDirectory, isGtkxPackage, warn } from "@gtkx/utils";
import { existsSync, realpathSync } from "node:fs";
import { resolveCwd } from "../internal/entry-arg.js";
import { ALL_FIELDS, isLinkedSource, PACKAGE_FIELDS, PROJECT_FIELDS } from "../internal/linked-packages.js";
import { dependencyNames, type Manifest, manifestPath, readManifest } from "./manifest.js";

type InstalledPackage = { name: string; version: string };
type FollowedPackage = { name: string; directory: string; manifest: Manifest };

const listedGtkxPackages = (root: string): InstalledPackage[] =>
    dependencyNames(readManifest(root), ALL_FIELDS)
        .filter(isGtkxPackage)
        .flatMap((name) => {
            const directory = installedDirectory(root, name);

            return directory === null ? [] : [{ name, version: readManifest(directory).version ?? "" }];
        });

const followedDependencies = (name: string, directory: string, manifest: Manifest): string[] => {
    const dependencies = dependencyNames(manifest, PACKAGE_FIELDS);

    if (isGtkxPackage(name)) {
        return dependencies.filter(isGtkxPackage);
    }

    return dependencies.some(isGtkxPackage) || isLinkedSource(directory) ? dependencies : [];
};

const followedPackages = (root: string): FollowedPackage[] => {
    const followed: Map<string, FollowedPackage> = new Map();

    const visit = (from: string, names: string[]): void => {
        for (const name of names) {
            const directory = installedDirectory(from, name);

            if (directory === null || followed.has(directory)) {
                continue;
            }

            const manifest = readManifest(directory);
            followed.set(directory, { name, directory, manifest });
            visit(directory, followedDependencies(name, directory, manifest));
        }
    };

    if (existsSync(manifestPath(root))) {
        const project = realpathSync(root);
        visit(project, dependencyNames(readManifest(project), PROJECT_FIELDS));
    }

    return [...followed.values()];
};

const installedGtkxPackages = (root: string): InstalledPackage[] =>
    followedPackages(root)
        .filter(({ name }) => isGtkxPackage(name))
        .map(({ name, manifest }) => ({ name, version: manifest.version ?? "" }));

const libraryGtkxPackages = (root: string): string[] => {
    const required = followedPackages(root)
        .filter(({ name }) => !isGtkxPackage(name))
        .flatMap(({ directory, manifest }) =>
            dependencyNames(manifest, PACKAGE_FIELDS).map((name) => ({ from: directory, name })),
        );

    const peers = dependencyNames(readManifest(root), ["peerDependencies"]).map((name) => ({ from: root, name }));

    return [
        ...new Set(
            [...peers, ...required]
                .filter(({ from, name }) => isGtkxPackage(name) && installedDirectory(from, name) !== null)
                .map(({ name }) => name),
        ),
    ];
};

const mostCommonVersion = (packages: InstalledPackage[]): string => {
    const counts: Map<string, number> = new Map();

    for (const { version } of packages) {
        counts.set(version, (counts.get(version) ?? 0) + 1);
    }

    return [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
};

const warnVersionSkew = (root: string): void => {
    const packages = installedGtkxPackages(root);

    if (new Set(packages.map(({ version }) => version)).size < 2) {
        return;
    }

    const expected = mostCommonVersion(packages);

    const mismatched = [
        ...new Set(
            packages.filter(({ version }) => version !== expected).map(({ name, version }) => `${name} ${version}`),
        ),
    ].sort();

    warn(
        `GTKX packages are on different versions (${mismatched.join(", ")}; the rest on ${expected}). ` +
            "Run gtkx upgrade to move them to one version.",
    );
};

const withVersionSkewCheck = <T extends ArgsDef>(command: CommandDef<T>): CommandDef<T> => ({
    ...command,
    setup: async (context) => {
        const { cwd } = context.args;
        warnVersionSkew(resolveCwd(typeof cwd === "string" ? { cwd } : {}));
        await command.setup?.(context);
    },
});

export { installedGtkxPackages, libraryGtkxPackages, listedGtkxPackages, withVersionSkewCheck };
