import { type Dirent, existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

type ListedFile = {
    absPath: string;
    rel: string;
};

const leadsToFile = (entry: Dirent): boolean => {
    const path = join(entry.parentPath, entry.name);

    return entry.isFile() || (entry.isSymbolicLink() && existsSync(path) && statSync(path).isFile());
};

/** Lists the files below `dir`, including those that its symbolic links lead to. */
const listFilesRecursive = (dir: string, shouldInclude?: (name: string) => boolean): ListedFile[] => {
    if (!existsSync(dir)) {
        return [];
    }

    return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => leadsToFile(entry) && (shouldInclude === undefined || shouldInclude(entry.name)))
        .map((entry) => {
            const absPath = join(entry.parentPath, entry.name);

            return { absPath, rel: relative(dir, absPath) };
        });
};

export { listFilesRecursive, type ListedFile };
