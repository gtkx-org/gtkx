import type { ApplicationConfig, Config } from "@gtkx/config";
import { isPathInside, isPathWithin } from "@gtkx/utils";
import { lstatSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { DeployArchName, DeployConfig, DeployPaths } from "../types.js";
import { DEFAULT_DEPLOY_OUT_DIR } from "../../internal/deploy-out-dir.js";
import { resolveApplicationIcon } from "../../internal/icon-path.js";
import {
    hasSymlinkComponent,
    type OutputDirectoryTransaction,
    outputStagingDir,
    prepareOutputDirectory,
    readRegularFile,
} from "../../internal/output-directory.js";

type PathsRequest = {
    root: string;
    deploy: DeployConfig;
    applicationIcon: Config["applicationIcon"];
    applicationId: ApplicationConfig["applicationId"];
    outDirOverride: string | undefined;
    arch: DeployArchName;
};

const DIST_DIR = "dist";
const DEPLOY_MARKER_FILENAME = ".gtkx-deploy.json";
const DEPLOY_MARKER = `${JSON.stringify({ generator: "gtkx-deploy", formatVersion: 1 })}\n`;
const LICENSE_CANDIDATES = ["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING", "COPYING.md"];

const isDeployMarker = (path: string): boolean => {
    return readRegularFile(path) === DEPLOY_MARKER;
};

const isReusableDeployDirectory = (path: string): boolean => {
    const entry = lstatSync(path, { throwIfNoEntry: false });

    if (entry === undefined) {
        return true;
    }

    return (
        entry.isDirectory() && (readdirSync(path).length === 0 || isDeployMarker(join(path, DEPLOY_MARKER_FILENAME)))
    );
};

const deployOutputError = (root: string, configured: string): Error =>
    new Error(
        `Cannot use "${configured}" as the deploy output directory: choose an empty directory or an ` +
            `earlier GTKX deploy directory below ${root}`,
    );

const assertSafeDeployOutDir = (root: string, outDir: string, configured: string): void => {
    const dist = join(root, DIST_DIR);
    const staging = outputStagingDir(root);

    if (isPathWithin(staging, outDir)) {
        throw new Error(
            `Cannot use "${configured}" as the deploy output directory: GTKX reserves ` +
                `${relative(root, staging)} for generated files`,
        );
    }

    if (
        outDir === dist ||
        !isPathInside(root, outDir) ||
        isPathInside(dist, outDir) ||
        hasSymlinkComponent(root, outDir)
    ) {
        throw deployOutputError(root, configured);
    }
};

const resolveOutDir = ({ root, deploy, outDirOverride }: PathsRequest): string => {
    const configured = outDirOverride ?? deploy.outDir ?? DEFAULT_DEPLOY_OUT_DIR;
    const outDir = resolve(root, configured);
    assertSafeDeployOutDir(root, outDir, configured);

    if (!isReusableDeployDirectory(outDir)) {
        throw deployOutputError(root, configured);
    }

    return outDir;
};

const prepareDeployOutDir = (root: string, outDir: string): OutputDirectoryTransaction => {
    const transaction = prepareOutputDirectory(root, outDir, { marker: DEPLOY_MARKER_FILENAME });

    try {
        writeFileSync(join(outDir, DEPLOY_MARKER_FILENAME), DEPLOY_MARKER, { flag: "wx" });

        return transaction;
    } catch (error) {
        transaction[Symbol.dispose]();
        throw error;
    }
};

const existingFile = (path: string): string | null =>
    statSync(path, { throwIfNoEntry: false })?.isFile() === true ? path : null;

const resolveLicenseFile = (root: string, configured: string | undefined): string | null => {
    if (configured !== undefined) {
        const path = resolve(root, configured);

        if (existingFile(path) === null) {
            throw new Error(`Cannot read the license file "${configured}": no such file under ${root}`);
        }

        return path;
    }

    return LICENSE_CANDIDATES.map((name) => existingFile(join(root, name))).find((path) => path !== null) ?? null;
};

const resolvePaths = (request: PathsRequest): DeployPaths => {
    const { root, deploy } = request;
    const outDir = resolveOutDir(request);
    const archDir = join(outDir, request.arch);

    return {
        root,
        dist: join(root, DIST_DIR),
        outDir,
        metadata: join(archDir, "metadata"),
        runtime: join(archDir, "runtime"),
        stage: join(archDir, "stage"),
        overlay: join(archDir, "overlay"),
        targets: join(archDir, "targets"),
        output: join(outDir, "out"),
        applicationIcon: resolveApplicationIcon(root, request.applicationId, request.applicationIcon),
        licenseFile: resolveLicenseFile(root, deploy.licenseFile),
        schemaFiles: [],
        librarySchemaFiles: [],
    };
};

export { prepareDeployOutDir, resolvePaths };
