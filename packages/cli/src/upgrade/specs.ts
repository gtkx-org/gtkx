import { getIndent, GLITTER_PACKAGE, GLITTER_RANGE, isGtkxPackage } from "@gtkx/utils";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { maxSatisfying, satisfies, valid, validRange } from "semver";
import { isMap, isScalar, parseDocument, type Document, type Scalar } from "yaml";
import { z } from "zod";
import type { Installer } from "./package-manager.js";
import type { Workspace } from "./workspace.js";
import { ALL_FIELDS, PROJECT_FIELDS } from "../internal/linked-packages.js";
import {
    type DependencyField,
    dependencyNames,
    type Manifest,
    manifestPath,
    parseManifest,
    readManifest,
} from "./manifest.js";

type SpecChange = { file: string; location: string; name: string; to: string } & (
    | { from: string }
    | { reason: string }
);

type KeptSpec = { file: string; name: string; spec: string };
type ManifestSpec = { field: DependencyField; name: string; spec: string; to: string | null };

type UpgradeTarget = {
    version: string;
    publishedVersions: string[];
    peers: Map<string, Record<string, string>>;
    withoutGlitter: string[];
};

type CatalogSpec = { location: string; name: string; spec: string; value: Scalar };

type UpgradePlan = {
    changes: SpecChange[];
    kept: KeptSpec[];
    excludingPeers: KeptSpec[];
    write: () => void;
};

const PEER_FIELD: DependencyField = "peerDependencies";
const VERSION_SPEC = /^(?<operator>\^|~|>=|=)?(?<version>\d\S*)$/;
const CATALOG_PROTOCOL = "catalog:";

const CATALOG_FILES: Record<Installer["name"], string | null> = {
    npm: null,
    pnpm: "pnpm-workspace.yaml",
    yarn: ".yarnrc.yml",
};

const DEFAULT_INDENT = "  ";
const CatalogsSchema = z.looseObject({ catalogs: z.record(z.string(), z.unknown()).optional() }).nullable();

const getRangeOperator = (spec: string): string | null => {
    const groups = VERSION_SPEC.exec(spec)?.groups;

    return groups?.version === undefined || valid(groups.version) === null ? null : (groups.operator ?? "");
};

const acceptsVersion = (range: string, version: string): boolean =>
    satisfies(version, range, { includePrerelease: true });

const installedSpec = (spec: string, { version, publishedVersions }: UpgradeTarget): string | null => {
    const operator = getRangeOperator(spec);

    if (operator === null) {
        return null;
    }

    const range = `${operator}${version}`;

    return maxSatisfying(publishedVersions, range) === version ? range : version;
};

const peerSpec = (spec: string, { version }: UpgradeTarget): string | null => {
    const operator = getRangeOperator(spec);

    return operator === null || acceptsVersion(spec, version) ? null : `${operator}${version}`;
};

const missingPeers = (
    manifest: Manifest,
    peers: UpgradeTarget["peers"],
): { field: DependencyField; name: string; range: string }[] => {
    const listed = new Set(dependencyNames(manifest, ALL_FIELDS));

    return PROJECT_FIELDS.flatMap((field) => {
        const missing: Map<string, string> = new Map();
        const dependents = dependencyNames(manifest, [field]);

        for (const dependent of dependents) {
            for (const [name, range] of Object.entries(peers.get(dependent) ?? {})) {
                if (!listed.has(name)) {
                    listed.add(name);
                    missing.set(name, range);
                    dependents.push(name);
                }
            }
        }

        return [...missing].map(([name, range]) => ({ field, name, range }));
    });
};

const withDependency = (specs: Record<string, string>, name: string, range: string): Record<string, string> =>
    Object.fromEntries(Object.entries({ ...specs, [name]: range }).sort(([a], [b]) => (a < b ? -1 : 1)));

const listGtkxSpecs = (manifest: Manifest, target: UpgradeTarget): ManifestSpec[] =>
    ALL_FIELDS.flatMap((field) =>
        Object.entries(manifest[field] ?? {})
            .filter(([name]) => isGtkxPackage(name))
            .map(([name, spec]) => ({
                field,
                name,
                spec,
                to: field === PEER_FIELD ? peerSpec(spec, target) : installedSpec(spec, target),
            })),
    );

const excludesVersion = ({ field, spec }: ManifestSpec, version: string): boolean =>
    field === PEER_FIELD && validRange(spec) !== null && !acceptsVersion(spec, version);

const planManifest = (directory: string, target: UpgradeTarget): UpgradePlan => {
    const file = manifestPath(directory);
    const text = readFileSync(file, "utf8");
    const document = z.record(z.string(), z.unknown()).parse(JSON.parse(text));
    const manifest = parseManifest(document);
    const specs = listGtkxSpecs(manifest, target);
    const unresolved = specs.filter(({ to }) => to === null);
    const changes: SpecChange[] = [];

    for (const { field, name, spec, to } of specs) {
        if (to !== null && to !== spec) {
            manifest[field] = { ...manifest[field], [name]: to };
            document[field] = manifest[field];
            changes.push({ file, location: field, name, from: spec, to });
        }
    }

    for (const { field, name, range } of missingPeers(manifest, target.peers)) {
        manifest[field] = withDependency(manifest[field] ?? {}, name, range);
        document[field] = manifest[field];
        changes.push({ file, location: field, name, to: range, reason: "a peer dependency of a GTKX package" });
    }

    if (target.withoutGlitter.includes(directory)) {
        document.devDependencies = withDependency(manifest.devDependencies ?? {}, GLITTER_PACKAGE, GLITTER_RANGE);

        changes.push({
            file,
            location: "devDependencies",
            name: GLITTER_PACKAGE,
            to: GLITTER_RANGE,
            reason: "which the project's configuration turns on",
        });
    }

    return {
        changes,
        kept: unresolved
            .filter(({ spec }) => !spec.startsWith(CATALOG_PROTOCOL))
            .map(({ name, spec }) => ({ file, name, spec })),
        excludingPeers: unresolved
            .filter((spec) => excludesVersion(spec, target.version))
            .map(({ name, spec }) => ({ file, name, spec })),
        write: () => {
            writeFileSync(
                file,
                `${JSON.stringify(document, null, getIndent(text, DEFAULT_INDENT))}${text.endsWith("\n") ? "\n" : ""}`,
            );
        },
    };
};

const catalogPaths = (document: Document): string[][] => {
    const names = Object.keys(CatalogsSchema.parse(document.toJS())?.catalogs ?? {});

    return [["catalog"], ...names.map((name) => ["catalogs", name])];
};

const gtkxCatalogSpecs = (document: Document): CatalogSpec[] =>
    catalogPaths(document).flatMap((path) => {
        const catalog = document.getIn(path);

        return (isMap(catalog) ? catalog.items : []).flatMap(({ key, value }) => {
            const name = isScalar(key) ? String(key.value) : "";

            return isGtkxPackage(name) && isScalar(value) && typeof value.value === "string"
                ? [{ location: path.join("."), name, spec: value.value, value }]
                : [];
        });
    });

const readCatalogs = (file: string): Document => parseDocument(readFileSync(file, "utf8"));

const planCatalogs = (file: string, target: UpgradeTarget): UpgradePlan => {
    const document = readCatalogs(file);
    const changes: SpecChange[] = [];

    for (const { location, name, spec, value } of gtkxCatalogSpecs(document)) {
        const to = installedSpec(spec, target);

        if (to !== null && to !== spec) {
            value.value = to;
            changes.push({ file, location, name, from: spec, to });
        }
    }

    return {
        changes,
        kept: [],
        excludingPeers: [],
        write: () => {
            writeFileSync(file, document.toString());
        },
    };
};

const findCatalogFile = ({ name, root }: Installer): string | null => {
    const file = CATALOG_FILES[name];

    return file !== null && existsSync(join(root, file)) ? join(root, file) : null;
};

const upgradedPackages = (workspace: Workspace, installer: Installer): string[] => {
    const catalogFile = findCatalogFile(installer);
    const manifests = workspace.members.map(readManifest);

    const specs = [
        ...manifests.flatMap((manifest) => ALL_FIELDS.flatMap((field) => Object.entries(manifest[field] ?? {}))),
        ...(catalogFile === null ? [] : gtkxCatalogSpecs(readCatalogs(catalogFile))).map(
            ({ name, spec }) => [name, spec] as const,
        ),
    ];

    return [
        ...new Set(
            specs
                .filter(([name, spec]) => isGtkxPackage(name) && getRangeOperator(spec) !== null)
                .map(([name]) => name),
        ),
    ];
};

const planUpgrade = (workspace: Workspace, installer: Installer, target: UpgradeTarget): UpgradePlan => {
    const catalogFile = findCatalogFile(installer);

    const plans = [
        ...workspace.members.map((member) => planManifest(member, target)),
        ...(catalogFile === null ? [] : [planCatalogs(catalogFile, target)]),
    ];

    const changed = plans.filter((plan) => plan.changes.length > 0);

    return {
        changes: plans.flatMap((plan) => plan.changes),
        kept: plans.flatMap((plan) => plan.kept),
        excludingPeers: plans.flatMap((plan) => plan.excludingPeers),
        write: () => {
            for (const plan of changed) {
                plan.write();
            }
        },
    };
};

export { planUpgrade, upgradedPackages, type UpgradePlan };
