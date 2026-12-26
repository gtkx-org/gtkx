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

/**
 * Reads the shared library list a typelib records, in the form of a GIR `shared-library` attribute, following the
 * header layout of GObject Introspection's `gitypelib-internal.h`. Typelibs store their offsets in the byte order of
 * the machine that compiled them.
 *
 * @returns The list, or undefined when the typelib records none.
 * @throws If the file is not a typelib of format version 4, or is truncated.
 */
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

/**
 * Finds the typelib of a namespace beside its GIR, then in the typelib directory of the GIR's installation prefix,
 * then on the typelib path.
 *
 * @returns The typelib's path, or undefined when none exists.
 */
const locateTypelib = (identifier: string, girFile: string, typelibPath: string[]): string | undefined =>
    typelibCandidates(identifier, girFile, typelibPath).find(existsSync);

const getLoaderName = (sharedLibrary: string): string =>
    SYSTEM_LIBRARY_DIRECTORIES.has(dirname(sharedLibrary)) && existsSync(sharedLibrary)
        ? (readElfInfo(sharedLibrary).soname ?? basename(sharedLibrary))
        : sharedLibrary;

const getLoaderNames = (sharedLibrary: string | undefined): string | undefined =>
    sharedLibrary?.split(SHARED_LIBRARY_SEPARATOR).map(getLoaderName).join(SHARED_LIBRARY_SEPARATOR);

/**
 * Determines where a namespace's bindings load its functions from: the `shared-library` attribute of its GIR, or, when
 * the GIR has none, the list its typelib records, as GJS reads it. A path to a file in a system library directory, one
 * the dynamic loader searches by default, is replaced by the file's soname, so the app asks the loader for the library
 * wherever it runs. The typelib is found as `locateTypelib` finds it, and its path is returned with the library.
 *
 * @param identifier GIR identifier of the namespace, such as `AstalBluetooth-0.1`.
 * @param girFile Path of the GIR file the namespace was read from.
 * @param attribute Value of the GIR's `shared-library` attribute.
 * @param typelibPath Resolves the system directories to search for typelibs.
 * @throws If the typelib found is not a usable typelib, or a path in a system library directory leads to a file that is
 * not a little-endian 64-bit ELF file.
 */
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
