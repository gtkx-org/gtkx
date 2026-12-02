import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type TutorialManifest = {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
};

const withSelfRanges = (ranges: Record<string, string>, version: string): Record<string, string> =>
    Object.fromEntries(
        Object.entries(ranges).map(([name, range]) => [name, name.startsWith("@gtkx/") ? `^${version}` : range]),
    );

const manifestPaths = (root: string): string[] => {
    const snapshots = join(root, "website/figures/tutorial");

    return [
        join(root, "tutorial/package.json"),
        ...readdirSync(snapshots)
            .map((chapter) => join(snapshots, chapter, "package.json"))
            .filter((path) => existsSync(path)),
    ];
};

/**
 * Sets the `@gtkx/*` ranges of the tutorial's manifest, and of the copies its chapter snapshots under `root` keep,
 * to `version`.
 */
const syncTutorialManifests = (root: string, version: string): void => {
    for (const path of manifestPaths(root)) {
        const manifest = JSON.parse(readFileSync(path, "utf8")) as TutorialManifest;

        for (const collection of ["dependencies", "devDependencies"] as const) {
            const ranges = manifest[collection];

            if (ranges) {
                manifest[collection] = withSelfRanges(ranges, version);
            }
        }

        writeFileSync(path, `${JSON.stringify(manifest, null, 4)}\n`);
    }
};

export { syncTutorialManifests };
