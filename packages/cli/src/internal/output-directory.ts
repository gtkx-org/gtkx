import {
    closeSync,
    constants,
    cpSync,
    existsSync,
    fstatSync,
    lstatSync,
    mkdirSync,
    mkdtempDisposableSync,
    openSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { cleanUpByExit } from "./exit-cleanup.js";

const STAGING_DIR = ".gtkx";

const outputStagingDir = (root: string): string => join(root, STAGING_DIR);

type OutputDirectoryOptions = {
    marker: string;
    preservedEntries?: readonly string[];
};

type DisposableDirectory = ReturnType<typeof mkdtempDisposableSync>;

type StagingDirectory = Disposable & {
    path: string;
};

type OutputDirectoryTransaction = Disposable & {
    commit: () => void;
    path: string;
};

type PreviousOutput = {
    path: string;
    staging: DisposableDirectory;
};

const hasSymlinkComponent = (root: string, target: string): boolean => {
    let current = root;

    for (const segment of relative(root, target).split(sep)) {
        current = join(current, segment);

        if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
            return true;
        }
    }

    return false;
};

const readRegularFile = (path: string): string | null => {
    try {
        const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

        try {
            return fstatSync(descriptor).isFile() ? readFileSync(descriptor, "utf8") : null;
        } finally {
            closeSync(descriptor);
        }
    } catch {
        return null;
    }
};

const copyPreservedEntries = (previous: string, path: string, preservedEntries: readonly string[]): void => {
    for (const name of preservedEntries) {
        const source = join(previous, name);

        if (lstatSync(source, { throwIfNoEntry: false }) !== undefined) {
            cpSync(source, join(path, name), { recursive: true });
        }
    }
};

const makeStagingDirectory = (root: string, prefix: string): DisposableDirectory => {
    const staging = outputStagingDir(root);

    if (hasSymlinkComponent(root, staging)) {
        throw new Error(`Staging directory ${relative(root, staging)} passes through a symbolic link`);
    }

    mkdirSync(staging, { recursive: true });

    return mkdtempDisposableSync(join(staging, prefix));
};

const createStagingDirectory = (root: string, prefix: string): StagingDirectory => {
    const directory = makeStagingDirectory(root, prefix);

    return { path: directory.path, [Symbol.dispose]: cleanUpByExit(() => directory.remove()) };
};

const capturePreviousOutput = (root: string, path: string): PreviousOutput | null => {
    if (lstatSync(path, { throwIfNoEntry: false }) === undefined) {
        return null;
    }

    const staging = makeStagingDirectory(root, "output-");
    const previous = join(staging.path, "previous");

    try {
        renameSync(path, previous);
    } catch (error) {
        staging.remove();
        throw error;
    }

    return { path: previous, staging };
};

/** Removes the marker last, so that a later command still recognizes a directory that could not be removed. */
const removeOutput = (path: string, marker: string): void => {
    const entries = existsSync(path) ? readdirSync(path) : [];

    for (const name of entries.filter((entry) => entry !== marker)) {
        rmSync(join(path, name), { recursive: true, force: true });
    }

    rmSync(path, { recursive: true, force: true });
};

const restoreOutputDirectory = (path: string, previous: PreviousOutput | null, marker: string): void => {
    try {
        removeOutput(path, marker);

        if (previous !== null) {
            renameSync(previous.path, path);
        }
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const kept = previous === null ? "" : ` Its previous contents are kept in ${previous.path}.`;

        throw new Error(`Could not restore ${path}: ${reason}.${kept}`, { cause: error });
    }

    previous?.staging.remove();
};

const prepareOutputDirectory = (
    root: string,
    path: string,
    { marker, preservedEntries = [] }: OutputDirectoryOptions,
): OutputDirectoryTransaction => {
    const previous = capturePreviousOutput(root, path);
    let isCommitted = false;

    const finish = cleanUpByExit(() => {
        if (isCommitted) {
            previous?.staging.remove();
        } else {
            restoreOutputDirectory(path, previous, marker);
        }
    });

    try {
        mkdirSync(path, { recursive: true });

        if (previous !== null) {
            copyPreservedEntries(previous.path, path, preservedEntries);
        }
    } catch (error) {
        finish();
        throw error;
    }

    return {
        path,
        commit: () => {
            isCommitted = true;
            finish();
        },
        [Symbol.dispose]: finish,
    };
};

export {
    type OutputDirectoryTransaction,
    createStagingDirectory,
    hasSymlinkComponent,
    outputStagingDir,
    prepareOutputDirectory,
    readRegularFile,
};
