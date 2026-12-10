import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type RetainedStagingDir = {
    getPath: () => string | null;
    adopt: (dir: string) => string;
    retain: () => string;
    release: () => void;
};

const removeTempDir = (dir: string): void => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
};

const createStagingDir = (prefix: string): string => mkdtempSync(join(tmpdir(), `gtkx-${prefix}-`));

const withStagingDir = <T>(prefix: string, produce: (dir: string) => T): T => {
    const dir = createStagingDir(prefix);

    try {
        return produce(dir);
    } finally {
        removeTempDir(dir);
    }
};

const retainedDirs: Set<string> = new Set();

const removeRetainedDirs = (): void => {
    for (const dir of retainedDirs) {
        removeTempDir(dir);
    }
};

const createRetainedStagingDir = (prefix: string): RetainedStagingDir => {
    let path: string | null = null;

    const release = (): void => {
        if (path !== null && retainedDirs.delete(path)) {
            removeTempDir(path);

            if (retainedDirs.size === 0) {
                process.removeListener("exit", removeRetainedDirs);
            }
        }

        path = null;
    };

    const retain = (): string => {
        if (path !== null) {
            return path;
        }

        if (retainedDirs.size === 0) {
            process.once("exit", removeRetainedDirs);
        }

        path = createStagingDir(prefix);
        retainedDirs.add(path);

        return path;
    };

    const adopt = (dir: string): string => {
        release();
        path = dir;

        return dir;
    };

    return {
        getPath: () => path,
        adopt,
        retain,
        release,
    };
};

export { createRetainedStagingDir, type RetainedStagingDir, withStagingDir };
