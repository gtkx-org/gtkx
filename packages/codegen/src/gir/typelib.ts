import { GIR_DIRECTORY } from "@gtkx/config/internal";
import { readElfInfo } from "@gtkx/utils";
import { existsSync, readFileSync } from "node:fs";
import { endianness } from "node:os";
import { basename, dirname, join } from "node:path";
import type { GirNamespace } from "./namespace.js";

type NamespaceLibrary = Pick<GirNamespace, "sharedLibrary" | "searchedTypelibs"> & { typelibFile: string | undefined };

const TYPELIB_MAGIC = "GOBJ\nMETADATA\r\n\x1a";
const TYPELIB_MAJOR_VERSION = 4;
const HEADER_SIZE = 112;
const MAJOR_VERSION_OFFSET = 16;
const SIZE_OFFSET = 40;
const SHARED_LIBRARY_OFFSET = 52;
const TYPELIB_DIRECTORY = "girepository-1.0";
const PREFIX_LIBRARY_DIRECTORIES = ["lib64", "lib"];
const SHARED_LIBRARY_SEPARATOR = ",";

const SYSTEM_LIBRARY_DIRECTORIES = new Set([
    "/app/lib",
    "/lib",
    "/lib64",
    "/lib/aarch64-linux-gnu",
    "/lib/x86_64-linux-gnu",
    "/usr/lib",
    "/usr/lib64",
    "/usr/lib/aarch64-linux-gnu",
    "/usr/lib/x86_64-linux-gnu",
]);

const readTypelibSharedLibrary = (path: string): string | undefined => {
    const typelib = readFileSync(path);

    const readOffset = (position: number): number =>
        endianness() === "LE" ? typelib.readUInt32LE(position) : typelib.readUInt32BE(position);

    const invalid = (reason: string): Error =>
        new Error(`${path} is not a usable GObject Introspection typelib: ${reason}.`);

    if (typelib.length < HEADER_SIZE || typelib.toString("latin1", 0, TYPELIB_MAGIC.length) !== TYPELIB_MAGIC) {
        throw invalid("it does not start with a typelib header");
    }

    const version = typelib.readUInt8(MAJOR_VERSION_OFFSET);

    if (version !== TYPELIB_MAJOR_VERSION) {
        throw invalid(`its format version is ${String(version)}, not ${String(TYPELIB_MAJOR_VERSION)}`);
    }

    const size = readOffset(SIZE_OFFSET);

    if (size !== typelib.length) {
        throw invalid(`its header records ${String(size)} bytes, but the file has ${String(typelib.length)}`);
    }

    const offset = readOffset(SHARED_LIBRARY_OFFSET);

    if (offset === 0) {
        return undefined;
    }

    const end = typelib.indexOf(0, offset);

    if (offset < HEADER_SIZE || end === -1) {
        throw invalid("its shared library string lies outside its string data");
    }

    return end === offset ? undefined : typelib.toString("utf8", offset, end);
};

const prefixTypelibDirectories = (girDirectory: string): string[] => {
    if (basename(girDirectory) !== GIR_DIRECTORY) {
        return [];
    }

    const parent = dirname(girDirectory);

    return basename(parent) === "share"
        ? PREFIX_LIBRARY_DIRECTORIES.map((directory) => join(dirname(parent), directory, TYPELIB_DIRECTORY))
        : [join(parent, TYPELIB_DIRECTORY)];
};

const typelibCandidates = (identifier: string, girFile: string, typelibPath: string[]): string[] => {
    const girDirectory = dirname(girFile);
    const directories = new Set([girDirectory, ...prefixTypelibDirectories(girDirectory), ...typelibPath]);

    return [...directories].map((directory) => join(directory, `${identifier}.typelib`));
};

const locateTypelib = (identifier: string, girFile: string, typelibPath: string[]): string | undefined =>
    typelibCandidates(identifier, girFile, typelibPath).find(existsSync);

const systemLibraryCandidates = (sharedLibrary: string): string[] => {
    if (sharedLibrary.includes("/")) {
        return SYSTEM_LIBRARY_DIRECTORIES.has(dirname(sharedLibrary)) ? [sharedLibrary] : [];
    }

    if (/\.so\.\d+$/.test(sharedLibrary)) {
        return [];
    }

    const filename = /\.so(?:\.|$)/.test(sharedLibrary) ? sharedLibrary : `${sharedLibrary}.so`;

    return [...SYSTEM_LIBRARY_DIRECTORIES].map((directory) => join(directory, filename));
};

const getLoaderName = (sharedLibrary: string): string => {
    const file = systemLibraryCandidates(sharedLibrary).find(existsSync);

    return file === undefined ? sharedLibrary : (readElfInfo(file).soname ?? basename(file));
};

const getLoaderNames = (sharedLibrary: string | undefined): string | undefined =>
    sharedLibrary?.split(SHARED_LIBRARY_SEPARATOR).map(getLoaderName).join(SHARED_LIBRARY_SEPARATOR);

const resolveNamespaceLibrary = (
    identifier: string,
    girFile: string,
    attribute: string | undefined,
    typelibPath: () => string[],
): NamespaceLibrary => {
    if (attribute !== undefined) {
        return { sharedLibrary: getLoaderNames(attribute), searchedTypelibs: undefined, typelibFile: undefined };
    }

    const candidates = typelibCandidates(identifier, girFile, typelibPath());
    const typelibFile = candidates.find(existsSync);

    return typelibFile === undefined
        ? { sharedLibrary: undefined, searchedTypelibs: candidates, typelibFile }
        : {
              sharedLibrary: getLoaderNames(readTypelibSharedLibrary(typelibFile)),
              searchedTypelibs: undefined,
              typelibFile,
          };
};

export { SHARED_LIBRARY_SEPARATOR, locateTypelib, resolveNamespaceLibrary };
