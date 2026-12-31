import { once } from "node:events";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { expect, test } from "vitest";
import { advanceReleaseChannel, checkReleaseChannel, publishPackage } from "./publish-package.ts";
import { packageAt, registryDocument, type RegistryPackage } from "./verify-release.ts";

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

const readLatest = async (release: RegistryPackage[]): Promise<(string | undefined)[]> =>
    Promise.all(release.map(async (entry) => (await registryDocument(entry))?.["dist-tags"]?.latest));

test("a release becomes the latest once the registry has every package", { timeout: 60_000 }, async () => {
    using root = mkdtempDisposableSync(join(tmpdir(), "gtkx-publish-"));
    await using worker = new Worker(new URL("registry-fixture.ts", import.meta.url));
    const [registry] = (await once(worker, "message")) as [string];
    const first = writeRelease(root.path, registry, "1.0.0");

    for (const directory of first) {
        await publishPackage(directory);
    }

    await advanceReleaseChannel(await checkReleaseChannel(first.map((directory) => packageAt(directory))));
    const [scaffold, react] = writeRelease(root.path, registry, "1.1.0") as [string, string];
    const release = await checkReleaseChannel([packageAt(scaffold), packageAt(react)]);
    await publishPackage(scaffold);
    await expect(advanceReleaseChannel(release, 1000)).rejects.toThrow();
    expect(await readLatest(release)).toEqual(["1.0.0", "1.0.0"]);
    await publishPackage(react);
    await advanceReleaseChannel(release);
    expect(await readLatest(release)).toEqual(["1.1.0", "1.1.0"]);
});
