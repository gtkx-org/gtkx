import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type TutorialManifest = {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
};

const withSelfRanges = (ranges: Record<string, string>, version: string): Record<string, string> =>
    Object.fromEntries(
        Object.entries(ranges).map(([name, range]) => [name, name.startsWith("@gtkx/") ? `^${version}` : range]),
    );

/**
 * Sets the `@gtkx/*` ranges of the tutorial's manifest under `root` to `version`. The packaging chapter's snapshot
 * links to that manifest, so it follows.
 */
const syncTutorialManifest = (root: string, version: string): void => {
    const path = join(root, "tutorial/package.json");
    const manifest = JSON.parse(readFileSync(path, "utf8")) as TutorialManifest;

    for (const collection of ["dependencies", "devDependencies"] as const) {
        const ranges = manifest[collection];

        if (ranges) {
            manifest[collection] = withSelfRanges(ranges, version);
        }
    }

    writeFileSync(path, `${JSON.stringify(manifest, null, 4)}\n`);
};

export { syncTutorialManifest };
