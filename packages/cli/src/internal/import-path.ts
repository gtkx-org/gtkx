import { createRequire } from "node:module";

const isRelativeImport = (source: string): boolean => source.startsWith("./") || source.startsWith("../");

const resolvePackageImport = (importer: string, source: string): string | null => {
    try {
        return createRequire(importer).resolve(source);
    } catch {
        return null;
    }
};

export { isRelativeImport, resolvePackageImport };
