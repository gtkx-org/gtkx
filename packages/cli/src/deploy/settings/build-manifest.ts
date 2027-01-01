import type { Config } from "@gtkx/config";
import { toPosixPath } from "@gtkx/utils";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { DeploySettings } from "../types.js";
import {
    BUILD_MANIFEST_FILENAME,
    type BuildManifest,
    buildManifestSchema,
    configDigest,
} from "../../internal/build-manifest.js";

type ExpectedBuildConfig = {
    config: Config;
    configFile: string;
    entry: string;
};

const invalidManifest = (path: string): Error =>
    new Error(`Cannot deploy: ${path} is not a valid GTKX build manifest. Run \`gtkx build\` again.`);

const parseBuildManifest = (value: unknown, path: string): BuildManifest => {
    const result = buildManifestSchema.safeParse(value);

    if (!result.success) {
        throw invalidManifest(path);
    }

    return result.data;
};

const assertBuildConfig = (
    settings: DeploySettings,
    manifestPath: string,
    manifest: BuildManifest,
    expected: ExpectedBuildConfig,
): void => {
    const expectedFile = toPosixPath(relative(settings.paths.root, expected.configFile));

    if (manifest.configFile !== expectedFile || manifest.configDigest !== configDigest(expected.config)) {
        throw new Error(
            `Cannot deploy: ${manifestPath} was built from a different GTKX configuration. Run \`gtkx build\` again.`,
        );
    }
};

const assertBuildEntry = (
    settings: DeploySettings,
    manifestPath: string,
    manifest: BuildManifest,
    expected: ExpectedBuildConfig,
): void => {
    const expectedEntry = toPosixPath(relative(settings.paths.root, expected.entry));

    if (manifest.entry !== expectedEntry) {
        throw new Error(
            `Cannot deploy: ${manifestPath} was built from ${manifest.entry}, not the application entry ` +
                `${expectedEntry}. Run \`gtkx build\` again, or drop --skip-build.`,
        );
    }
};

const readBuildManifest = (settings: DeploySettings, expected: ExpectedBuildConfig): BuildManifest => {
    const manifestPath = join(settings.paths.dist, BUILD_MANIFEST_FILENAME);

    if (!existsSync(manifestPath)) {
        throw new Error(`Cannot deploy: ${manifestPath} is missing. Run \`gtkx build\` first.`);
    }

    const parsed: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
    const manifest = parseBuildManifest(parsed, manifestPath);
    assertBuildConfig(settings, manifestPath, manifest, expected);
    assertBuildEntry(settings, manifestPath, manifest, expected);

    return manifest;
};

export { readBuildManifest };
