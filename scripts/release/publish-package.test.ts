import { once } from "node:events";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { expect, test } from "vitest";
import { advanceReleaseChannel, checkReleaseChannel, publishPackage } from "./publish-package.ts";
import { packageAt } from "./verify-release.ts";

type Packument = { "dist-tags": Record<string, string>; versions: Record<string, unknown> };

const NAMES = ["create-gtkx", "@gtkx/react"];

const { packageManager } = JSON.parse(readFileSync(join(import.meta.dirname, "../../package.json"), "utf8")) as {
    packageManager: string;
};

const writeRelease = (root: string, registry: string, version: string): string[] =>
    NAMES.map((name) => {
        const directory = join(root, name);
        mkdirSync(directory, { recursive: true });

        writeFileSync(
            join(directory, "package.json"),
            JSON.stringify({ name, version, packageManager, publishConfig: { registry } }),
        );

        writeFileSync(
            join(directory, ".npmrc"),
            `registry=${registry}\n${registry.slice("http:".length)}:_authToken=test\n`,
        );

        return directory;
    });

const readPackuments = async (registry: string): Promise<Packument[]> =>
    Promise.all(
        NAMES.map(async (name) => {
            const response = await fetch(new URL(encodeURIComponent(name), registry));

            return (await response.json()) as Packument;
        }),
    );

const readLatest = async (registry: string): Promise<(string | undefined)[]> =>
    (await readPackuments(registry)).map((packument) => packument["dist-tags"].latest);

test("a release becomes the latest once the registry has every package", { timeout: 60_000 }, async () => {
    using root = mkdtempDisposableSync(join(tmpdir(), "gtkx-publish-"));
    await using worker = new Worker(new URL("registry-fixture.ts", import.meta.url));
    const [registry] = (await once(worker, "message")) as [string];

    for (const directory of writeRelease(root.path, registry, "1.0.0")) {
        await publishPackage(directory);
    }

    await advanceReleaseChannel(await checkReleaseChannel(NAMES.map((name) => packageAt(join(root.path, name)))));
    expect(await readLatest(registry)).toEqual(["1.0.0", "1.0.0"]);

    const [scaffold, react] = writeRelease(root.path, registry, "1.1.0") as [string, string];
    const release = await checkReleaseChannel([packageAt(scaffold), packageAt(react)]);
    await publishPackage(scaffold);
    const [published] = await readPackuments(registry);
    expect(Object.keys(published?.versions ?? {})).toContain("1.1.0");
    await expect(advanceReleaseChannel(release, 1)).rejects.toThrow();
    expect(await readLatest(registry)).toEqual(["1.0.0", "1.0.0"]);

    await publishPackage(react);
    await advanceReleaseChannel(release);
    expect(await readLatest(registry)).toEqual(["1.1.0", "1.1.0"]);
});
