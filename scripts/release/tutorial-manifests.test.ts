import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { syncTutorialManifests } from "./tutorial-manifests.ts";

test("moves the tutorial and the manifests its chapter snapshots keep to the released version", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-tutorial-manifests-"));
    const paths = ["tutorial/package.json", "website/figures/tutorial/packaging/package.json"].map((path) =>
        join(directory.path, path),
    );
    mkdirSync(join(directory.path, "website/figures/tutorial/a-window"), { recursive: true });

    for (const path of paths) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(
            path,
            JSON.stringify({
                dependencies: { "@gtkx/react": "^2.0.0", react: "^19.2.0" },
                devDependencies: { "@gtkx/cli": "^2.0.0" },
            }),
        );
    }

    syncTutorialManifests(directory.path, "2.1.0");

    for (const path of paths) {
        expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
            dependencies: { "@gtkx/react": "^2.1.0", react: "^19.2.0" },
            devDependencies: { "@gtkx/cli": "^2.1.0" },
        });
    }
});
