import {
    closeSync,
    constants,
    cpSync,
    fstatSync,
    lstatSync,
    mkdirSync,
    mkdtempDisposableSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";

const STAGING_DIR = ".gtkx";

const outputStagingDir = (root: string): string => join(root, STAGING_DIR);

type OutputDirectoryOptions = {
    preservedEntries?: readonly string[];
};

type DisposableDirectory = ReturnType<typeof mkdtempDisposableSync>;

type OutputDirectoryTransaction = Disposable & {
    commit: () => void;
    path: string;
};

type OutputDirectoryTransactionRequest = {
    hasPrevious: boolean;
    path: string;
    previous: string;
    temporary: DisposableDirectory;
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

const capturePreviousOutput = (path: string, previous: string, hasPrevious: boolean): void => {
    mkdirSync(dirname(path), { recursive: true });

    if (hasPrevious) {
        renameSync(path, previous);
    }
};

const createFreshOutput = (
    path: string,
    previous: string,
    hasPrevious: boolean,
    preservedEntries: readonly string[],
): void => {
    mkdirSync(path);

    if (hasPrevious) {
        copyPreservedEntries(previous, path, preservedEntries);
    }
};

const restoreOutputDirectory = (
    path: string,
    previous: string,
    hasPrevious: boolean,
    temporary: DisposableDirectory,
): void => {
    try {
        rmSync(path, { recursive: true, force: true });

        if (hasPrevious) {
            renameSync(previous, path);
        }
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const kept = hasPrevious ? ` Its previous contents are kept in ${previous}.` : "";

        throw new Error(`Could not restore ${path} after the failure: ${reason}.${kept}`, { cause: error });
    }

    temporary.remove();
};

const createOutputDirectoryTransaction = (request: OutputDirectoryTransactionRequest): OutputDirectoryTransaction => {
    const { hasPrevious, path, previous, temporary } = request;
    let isFinished = false;

    return {
        path,
        commit: () => {
            isFinished = true;
            temporary.remove();
        },
        [Symbol.dispose]: () => {
            if (isFinished) {
                return;
            }

            isFinished = true;
            restoreOutputDirectory(path, previous, hasPrevious, temporary);
        },
    };
};

const createStagingDirectory = (root: string, prefix: string): DisposableDirectory => {
    const staging = outputStagingDir(root);

    if (hasSymlinkComponent(root, staging)) {
        throw new Error(`Staging directory ${relative(root, staging)} passes through a symbolic link`);
    }

    mkdirSync(staging, { recursive: true });

    return mkdtempDisposableSync(join(staging, prefix));
};

const prepareOutputDirectory = (
    root: string,
    path: string,
    options: OutputDirectoryOptions = {},
): OutputDirectoryTransaction => {
    const temporary = createStagingDirectory(root, "output-");
    const previous = join(temporary.path, "previous");
    const hasPrevious = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
    const preservedEntries = options.preservedEntries ?? [];

    try {
        capturePreviousOutput(path, previous, hasPrevious);
    } catch (error) {
        temporary.remove();
        throw error;
    }

    try {
        createFreshOutput(path, previous, hasPrevious, preservedEntries);
    } catch (error) {
        restoreOutputDirectory(path, previous, hasPrevious, temporary);
        throw error;
    }

    return createOutputDirectoryTransaction({
        path,
        previous,
        hasPrevious,
        temporary,
    });
};

export {
    type OutputDirectoryTransaction,
    createStagingDirectory,
    hasSymlinkComponent,
    outputStagingDir,
    prepareOutputDirectory,
    readRegularFile,
};
