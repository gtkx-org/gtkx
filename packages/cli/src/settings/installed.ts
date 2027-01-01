import { dataDirs } from "@gtkx/utils";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
    createSchemaResolver,
    type ParsedSchemaFile,
    parseSchemaFile,
    type RawSchema,
    type RawSchemaFile,
} from "./parser.js";

const INSTALLED_SCHEMA_PREFIX = "gsettings:";
const SCHEMA_DIR = join("glib-2.0", "schemas");
const SCHEMA_FILE_RE = /\.(?:gschema|enums)\.xml$/;

const schemaDirs = (): string[] => [
    ...(process.env.GSETTINGS_SCHEMA_DIR ?? "").split(":").filter((dir) => dir.length > 0),
    ...dataDirs().map((dir) => join(dir, SCHEMA_DIR)),
];

const glitterSchemaDir = (glitterDir: string): string => join(glitterDir, "share", SCHEMA_DIR);

const schemaFilesIn = (dir: string): string[] =>
    existsSync(dir)
        ? readdirSync(dir)
              .filter((name) => SCHEMA_FILE_RE.test(name))
              .map((name) => join(dir, name))
        : [];

const mentions = (path: string, name: string): boolean => {
    const text = readFileSync(path, "utf8");

    return text.includes(`"${name}"`) || text.includes(`'${name}'`);
};

const schemaReferences = ({ extendsId, keys }: RawSchema): string[] =>
    [extendsId, ...keys.map(({ values }) => values)].filter((reference) => typeof reference === "string");

const parseDeclarations = (paths: string[], id: string): RawSchemaFile[] => {
    const files: Map<string, RawSchemaFile> = new Map();
    const visited: Set<string> = new Set();

    const visit = (name: string): void => {
        if (visited.has(name)) {
            return;
        }

        visited.add(name);

        for (const path of paths.filter((candidate) => !files.has(candidate) && mentions(candidate, name))) {
            files.set(path, parseSchemaFile(path, basename(path)));
        }

        const references = files
            .values()
            .flatMap((file) => file.schemas)
            .filter((schema) => schema.id === name)
            .flatMap(schemaReferences);

        for (const reference of references) {
            visit(reference);
        }
    };

    visit(id);

    return [...files.values()];
};

const declares = (file: RawSchemaFile, id: string): boolean => file.schemas.some((schema) => schema.id === id);

const isSchemaDeclared = (paths: string[], id: string): boolean =>
    parseDeclarations(paths, id).some((file) => declares(file, id));

const readInstalledSchema = (id: string, glitterDirs: string[]): ParsedSchemaFile => {
    for (const dir of [...glitterDirs.map(glitterSchemaDir), ...schemaDirs()]) {
        const files = parseDeclarations(schemaFilesIn(dir), id);
        const file = files.find((candidate) => declares(candidate, id));

        if (file !== undefined) {
            return createSchemaResolver(files)({ ...file, schemas: file.schemas.filter((schema) => schema.id === id) });
        }
    }

    throw new Error(`No GSettings schema directory declares the schema ${id}; install the package that provides it`);
};

const installedSchemaSpecifier = (id: string): string => `${INSTALLED_SCHEMA_PREFIX}${id}`;

export {
    glitterSchemaDir,
    INSTALLED_SCHEMA_PREFIX,
    installedSchemaSpecifier,
    isSchemaDeclared,
    readInstalledSchema,
    schemaFilesIn,
};
