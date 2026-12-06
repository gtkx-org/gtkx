import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";

type Manifest = {
    name: string;
    version: string;
    private?: boolean;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

const ROOT = join(import.meta.dirname, "../..");

const readPackedManifest = (filename: string): Manifest =>
    JSON.parse(execFileSync("tar", ["-xzOf", filename, "package/package.json"], { encoding: "utf8" })) as Manifest;

let published = new Map<string, Manifest>();

beforeAll(() => {
    using destination = mkdtempDisposableSync(join(tmpdir(), "gtkx-published-manifests-"));
    const packed = JSON.parse(
        execFileSync(
            "pnpm",
            ["--recursive", "--filter", "./packages/*", "pack", "--json", "--pack-destination", destination.path],
            { cwd: ROOT, encoding: "utf8" },
        ),
    ) as { filename: string }[];

    published = new Map(
        packed
            .map(({ filename }) => readPackedManifest(filename))
            .filter((manifest) => manifest.private !== true)
            .map((manifest) => [manifest.name, manifest]),
    );
});

const isOptionalPeer = (manifest: Manifest, peer: string): boolean =>
    manifest.peerDependenciesMeta?.[peer]?.optional === true;

const siblingRanges = (manifest: Manifest): [string, string][] =>
    [...Object.entries(manifest.dependencies ?? {}), ...Object.entries(manifest.peerDependencies ?? {})].filter(
        ([name]) => published.has(name),
    );

test("published packages require their own release of every other GTKX package", () => {
    const mismatched = [...published.values()].flatMap((manifest) =>
        siblingRanges(manifest)
            .filter(([, range]) => range !== manifest.version)
            .map(([name, range]) => `${manifest.name} -> ${name}@${range}`),
    );

    expect(mismatched).toEqual([]);
});

test("published packages forward the peers their GTKX dependencies require, without making them optional", () => {
    const missing = [...published.values()].flatMap((manifest) =>
        Object.keys(manifest.dependencies ?? {}).flatMap((dependency) => {
            const required = published.get(dependency);

            if (required === undefined) {
                return [];
            }

            return Object.keys(required.peerDependencies ?? {})
                .filter((peer) => !isOptionalPeer(required, peer))
                .filter((peer) => manifest.dependencies?.[peer] === undefined)
                .filter((peer) => manifest.peerDependencies?.[peer] === undefined || isOptionalPeer(manifest, peer))
                .map((peer) => `${manifest.name} -> ${dependency} needs ${peer}`);
        }),
    );

    expect(missing).toEqual([]);
});
