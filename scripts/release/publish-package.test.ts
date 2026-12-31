import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { Worker } from "node:worker_threads";
import { expect, test } from "vitest";
import { advanceReleaseChannel, checkReleaseChannel } from "./publish-package.ts";
import {
    nativePlatforms,
    packageAt,
    readManifest,
    registryDocument,
    type PackageManifest,
    type RegistryPackage,
} from "./verify-release.ts";

const NAMES = ["create-gtkx", "@gtkx/react"];
const NATIVE_DIRECTORY = join(import.meta.dirname, "../../packages/native");

const { packageManager } = JSON.parse(readFileSync(join(import.meta.dirname, "../../package.json"), "utf8")) as {
    packageManager: string;
};

const run = promisify(execFile);

const writePackage = (root: string, registry: string, manifest: PackageManifest & { name: string }): string => {
    const directory = join(root, manifest.name);
    mkdirSync(directory, { recursive: true });

    writeFileSync(
        join(directory, "package.json"),
        JSON.stringify({ ...manifest, packageManager, publishConfig: { registry } }),
    );

    writeFileSync(
        join(directory, ".npmrc"),
        `registry=${registry}\n${registry.slice("http:".length)}:_authToken=test\n`,
    );

    return directory;
};

const writeRelease = (root: string, registry: string, version: string): string[] =>
    NAMES.map((name) => writePackage(root, registry, { name, version }));

const uploadAtOnce = async (directories: string[]): Promise<string[]> => {
    const uploads = await Promise.allSettled(
        directories.map(async (directory) =>
            run(process.execPath, [join(import.meta.dirname, "publish-package.ts")], { cwd: directory }),
        ),
    );

    return uploads.map(({ status }) => status);
};

const checkChannel = async (directories: string[]): Promise<RegistryPackage[]> =>
    checkReleaseChannel(directories.map((directory) => packageAt(directory)));

const readLatest = async (release: RegistryPackage[]): Promise<(string | undefined)[]> =>
    Promise.all(release.map(async (entry) => (await registryDocument(entry))?.["dist-tags"]?.latest));

test("packages uploaded at once become the latest when the registry has them all", { timeout: 60_000 }, async () => {
    using root = mkdtempDisposableSync(join(tmpdir(), "gtkx-publish-"));
    await using worker = new Worker(new URL("registry-fixture.ts", import.meta.url));
    const [registry] = (await once(worker, "message")) as [string];
    const directories = writeRelease(root.path, registry, "1.0.0");
    const release = await checkChannel(directories);
    expect(await uploadAtOnce(directories)).toEqual(["fulfilled", "fulfilled"]);
    await advanceReleaseChannel(release);
    expect(await readLatest(release)).toEqual(["1.0.0", "1.0.0"]);
});

test("a failed upload leaves the latest release in place until a rerun", { timeout: 60_000 }, async () => {
    using root = mkdtempDisposableSync(join(tmpdir(), "gtkx-publish-"));
    await using worker = new Worker(new URL("registry-fixture.ts", import.meta.url));
    const [registry] = (await once(worker, "message")) as [string];
    const first = writeRelease(root.path, registry, "1.0.0");
    await uploadAtOnce(first);
    await advanceReleaseChannel(await checkChannel(first));
    const second = writeRelease(root.path, registry, "1.1.0");
    const release = await checkChannel(second);
    worker.postMessage("create-gtkx");
    expect(await uploadAtOnce(second)).toEqual(["rejected", "fulfilled"]);
    await expect(advanceReleaseChannel(release, 2000)).rejects.toThrow();
    expect(await readLatest(release)).toEqual(["1.0.0", "1.0.0"]);
    expect(await uploadAtOnce(second)).toEqual(["fulfilled", "fulfilled"]);
    await advanceReleaseChannel(release);
    expect(await readLatest(release)).toEqual(["1.1.0", "1.1.0"]);
});

test("the registry has the native binaries before @gtkx/native is uploaded", { timeout: 60_000 }, async () => {
    using root = mkdtempDisposableSync(join(tmpdir(), "gtkx-publish-"));
    await using worker = new Worker(new URL("registry-fixture.ts", import.meta.url));
    const [registry] = (await once(worker, "message")) as [string];
    const manifest = { ...readManifest(NATIVE_DIRECTORY), name: "@gtkx/native", version: "1.0.0" };
    const directory = writePackage(root.path, registry, manifest);
    const platforms = nativePlatforms(directory);
    mkdirSync(join(directory, "artifacts"));

    for (const platform of platforms) {
        writeFileSync(join(directory, "artifacts", `native.${platform}.node`), "");
    }

    await run(process.execPath, [join(NATIVE_DIRECTORY, "tools/prepublish.ts")], {
        cwd: directory,
        env: {
            ...process.env,
            PATH: [join(NATIVE_DIRECTORY, "node_modules/.bin"), process.env.PATH].join(delimiter),
            NPM_CONFIG_USERCONFIG: join(directory, ".npmrc"),
        },
    });

    const binaries = platforms.map(async (platform) =>
        registryDocument({ ...packageAt(directory), name: `@gtkx/native-${platform}`, registry: new URL(registry) }),
    );

    expect((await Promise.all(binaries)).map((binary) => Object.keys(binary?.versions ?? {}))).toEqual(
        platforms.map(() => ["1.0.0"]),
    );
});
