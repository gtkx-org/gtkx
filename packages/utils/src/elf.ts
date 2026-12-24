import { closeSync, openSync, readFileSync, readSync } from "node:fs";

type ElfSection = {
    name: string;
    offset: number;
    size: number;
};

/** What a little-endian 64-bit ELF file declares about the machine it runs on and what it links against. */
type ElfInfo = {
    /** The `e_machine` field of its header, such as 62 for x86-64. */
    machine: number;
    /** Its `DT_NEEDED` entries: the shared libraries it links against. */
    needed: string[];
    /** The directories of its `DT_RPATH`, which also apply to the libraries it loads, as written. */
    rpath: string[];
    /** The directories of its `DT_RUNPATH`, which replace every `DT_RPATH` for the libraries it links, as written. */
    runpath: string[];
    /** Its `DT_SONAME`, or null when it declares none. */
    soname: string | null;
    /** The newest `GLIBC_` symbol version its dynamic strings name, as `major.minor`, or null when they name none. */
    glibcMinimum: string | null;
};

type DynamicEntry = {
    tag: number;
    value: number;
};

const ELF_MAGIC = "ELF";
const ELF_MAGIC_SIZE = 4;
const CLASS_64 = 2;
const LITTLE_ENDIAN = 1;
const OFFSET_CLASS = 4;
const OFFSET_DATA = 5;
const OFFSET_MACHINE = 0x12;
const OFFSET_SECTION_HEADERS = 0x28;
const OFFSET_SECTION_ENTRY_SIZE = 0x3a;
const OFFSET_SECTION_COUNT = 0x3c;
const OFFSET_SECTION_NAME_INDEX = 0x3e;
const SECTION_NAME = 0;
const SECTION_OFFSET = 24;
const SECTION_SIZE = 32;
const DYNAMIC_ENTRY_SIZE = 16;
const DT_NULL = 0;
const DT_NEEDED = 1;
const DT_SONAME = 14;
const DT_RPATH = 15;
const DT_RUNPATH = 29;
const PATH_SEPARATOR = ":";
const DYNAMIC_VALUE_OFFSET = 8;
const GLIBC_VERSION = /GLIBC_(\d+)\.(\d+)/g;
const VERSION_RADIX = 1000;

const hasElfMagic = (buffer: Buffer): boolean =>
    buffer.length >= OFFSET_CLASS && buffer.subarray(0, 4).toString("latin1") === ELF_MAGIC;

const assertElf64 = (buffer: Buffer, path: string): void => {
    if (buffer.length < OFFSET_SECTION_NAME_INDEX || !hasElfMagic(buffer)) {
        throw new Error(`Cannot read ${path}: it is not an ELF binary`);
    }

    if (buffer.readUInt8(OFFSET_CLASS) !== CLASS_64 || buffer.readUInt8(OFFSET_DATA) !== LITTLE_ENDIAN) {
        throw new Error(`Cannot read ${path}: only little-endian 64-bit ELF binaries are supported`);
    }
};

const readCString = (buffer: Buffer, start: number): string => {
    const end = buffer.indexOf(0, start);

    return buffer.subarray(start, end === -1 ? buffer.length : end).toString("latin1");
};

const readSection = (buffer: Buffer, base: number, names: Buffer): ElfSection => ({
    name: readCString(names, buffer.readUInt32LE(base + SECTION_NAME)),
    offset: Number(buffer.readBigUInt64LE(base + SECTION_OFFSET)),
    size: Number(buffer.readBigUInt64LE(base + SECTION_SIZE)),
});

const readSections = (buffer: Buffer): ElfSection[] => {
    const headers = Number(buffer.readBigUInt64LE(OFFSET_SECTION_HEADERS));
    const entrySize = buffer.readUInt16LE(OFFSET_SECTION_ENTRY_SIZE);
    const count = buffer.readUInt16LE(OFFSET_SECTION_COUNT);
    const nameIndex = buffer.readUInt16LE(OFFSET_SECTION_NAME_INDEX);
    const nameBase = headers + nameIndex * entrySize;
    const nameOffset = Number(buffer.readBigUInt64LE(nameBase + SECTION_OFFSET));
    const nameSize = Number(buffer.readBigUInt64LE(nameBase + SECTION_SIZE));
    const names = buffer.subarray(nameOffset, nameOffset + nameSize);

    return Array.from({ length: count }, (_, index) => readSection(buffer, headers + index * entrySize, names));
};

const sectionFor = (sections: ElfSection[], name: string): ElfSection | undefined =>
    sections.find((section) => section.name === name);

const readDynamicEntries = (buffer: Buffer, dynamic: ElfSection): DynamicEntry[] => {
    const entries: DynamicEntry[] = [];

    for (let cursor = 0; cursor + DYNAMIC_ENTRY_SIZE <= dynamic.size; cursor += DYNAMIC_ENTRY_SIZE) {
        const base = dynamic.offset + cursor;
        const tag = Number(buffer.readBigUInt64LE(base));

        if (tag === DT_NULL) {
            break;
        }

        entries.push({ tag, value: Number(buffer.readBigUInt64LE(base + DYNAMIC_VALUE_OFFSET)) });
    }

    return entries;
};

const readDynamicStrings = (entries: DynamicEntry[], strings: Buffer, tag: number): string[] =>
    entries.filter((entry) => entry.tag === tag).map((entry) => readCString(strings, entry.value));

const readSearchPath = (entries: DynamicEntry[], strings: Buffer, tag: number): string[] =>
    readDynamicStrings(entries, strings, tag).flatMap((value) => value.split(PATH_SEPARATOR));

const getRank = (version: number[]): number => (version[0] ?? 0) * VERSION_RADIX + (version[1] ?? 0);

const highestVersion = (versions: number[][]): number[] | null => {
    let highest: number[] | null = null;

    for (const version of versions) {
        if (highest === null || getRank(version) > getRank(highest)) {
            highest = version;
        }
    }

    return highest;
};

const formatVersion = (version: number[] | null): string | null =>
    version === null ? null : `${String(version[0] ?? 0)}.${String(version[1] ?? 0)}`;

const readGlibcMinimum = (strings: Buffer): string | null => {
    const found = strings
        .toString("latin1")
        .matchAll(GLIBC_VERSION)
        .map((match) => [Number(match[1]), Number(match[2])])
        .toArray();

    return formatVersion(highestVersion(found));
};

const stringTable = (buffer: Buffer, dynstr: ElfSection | undefined): Buffer =>
    dynstr === undefined ? Buffer.alloc(0) : buffer.subarray(dynstr.offset, dynstr.offset + dynstr.size);

const readElfBuffer = (buffer: Buffer, path: string): ElfInfo => {
    assertElf64(buffer, path);
    const sections = readSections(buffer);
    const strings = stringTable(buffer, sectionFor(sections, ".dynstr"));
    const dynamic = sectionFor(sections, ".dynamic");
    const entries = dynamic === undefined ? [] : readDynamicEntries(buffer, dynamic);

    return {
        machine: buffer.readUInt16LE(OFFSET_MACHINE),
        needed: readDynamicStrings(entries, strings, DT_NEEDED),
        rpath: readSearchPath(entries, strings, DT_RPATH),
        runpath: readSearchPath(entries, strings, DT_RUNPATH),
        soname: readDynamicStrings(entries, strings, DT_SONAME)[0] ?? null,
        glibcMinimum: readGlibcMinimum(strings),
    };
};

/**
 * Reads what an ELF file declares.
 *
 * @throws If the file cannot be read, or is not a little-endian 64-bit ELF file.
 */
const readElfInfo = (path: string): ElfInfo => readElfBuffer(readFileSync(path), path);

const readFilePrefix = (descriptor: number, size: number): Buffer => {
    const buffer = Buffer.alloc(size);
    const bytesRead = readSync(descriptor, buffer, 0, size, 0);

    return buffer.subarray(0, bytesRead);
};

/**
 * Reads what a file declares if it is an ELF file.
 *
 * @returns What the file declares, or null when it does not start with the ELF magic number.
 * @throws If the file cannot be read, or is an ELF file that is not little-endian and 64-bit.
 */
const readOptionalElfInfo = (path: string): ElfInfo | null => {
    const descriptor = openSync(path, "r");

    try {
        const prefix = readFilePrefix(descriptor, ELF_MAGIC_SIZE);

        return hasElfMagic(prefix) ? readElfBuffer(readFileSync(descriptor), path) : null;
    } finally {
        closeSync(descriptor);
    }
};

/**
 * Finds the newest glibc version that the ELF files among the given files require.
 *
 * @returns The version as `major.minor`, or null when none of the files is an ELF file that names one.
 * @throws If a file cannot be read, or is an ELF file that is not little-endian and 64-bit.
 */
const glibcMinimumForFiles = (paths: Iterable<string>): string | null => {
    const versions: number[][] = [];

    for (const path of paths) {
        const minimum = readOptionalElfInfo(path)?.glibcMinimum;

        if (minimum !== undefined && minimum !== null) {
            versions.push(minimum.split(".").map(Number));
        }
    }

    return formatVersion(highestVersion(versions));
};

export { type ElfInfo, glibcMinimumForFiles, readElfInfo, readOptionalElfInfo };
