import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { syncTutorialManifest } from "./tutorial-manifests.ts";

test("moves the tutorial's manifest to the released version", () => {
    using directory = mkdtempDisposableSync(join(tmpdir(), "gtkx-tutorial-manifests-"));
    const path = join(directory.path, "tutorial/package.json");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
        path,
        JSON.stringify({
            dependencies: { "@gtkx/react": "^2.0.0", react: "^19.2.0" },
            devDependencies: { "@gtkx/cli": "^2.0.0" },
        }),
    );

    syncTutorialManifest(directory.path, "2.1.0");

    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
        dependencies: { "@gtkx/react": "^2.1.0", react: "^19.2.0" },
        devDependencies: { "@gtkx/cli": "^2.1.0" },
    });
});
