import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { XDG_DATA_DIRS_DEFAULT } from "../internal/xdg-data-dirs.js";
import { createSchemaResolver, type ParsedSchemaFile, parseSchemaFile, type RawSchemaFile } from "./parser.js";

const INSTALLED_SCHEMA_PREFIX = "gsettings:";
const SCHEMA_DIR = join("glib-2.0", "schemas");
const SCHEMA_FILE_RE = /\.(?:gschema|enums)\.xml$/;

const searchPath = (value: string | undefined): string[] => (value ?? "").split(":").filter((dir) => dir.length > 0);

const schemaDirs = (): string[] => [
    ...searchPath(process.env.GSETTINGS_SCHEMA_DIR),
    join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), SCHEMA_DIR),
    ...searchPath(process.env.XDG_DATA_DIRS || XDG_DATA_DIRS_DEFAULT).map((dir) => join(dir, SCHEMA_DIR)),
];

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

        for (const schema of files.values().flatMap((file) => file.schemas)) {
            if (schema.id === name) {
                for (const reference of [schema.extendsId, ...schema.keys.map((key) => key.values)]) {
                    if (typeof reference === "string") {
                        visit(reference);
                    }
                }
            }
        }
    };

    visit(id);

    return [...files.values()];
};

/**
 * Reads the installed GSettings schema `id` from the first directory GLib searches that declares it, with the enums
 * and inherited keys the files beside it declare. Only the files that name the schema or one of its dependencies are
 * parsed.
 */
const readInstalledSchema = (id: string): ParsedSchemaFile => {
    for (const dir of schemaDirs()) {
        const files = parseDeclarations(schemaFilesIn(dir), id);
        const file = files.find((candidate) => candidate.schemas.some((schema) => schema.id === id));

        if (file !== undefined) {
            return createSchemaResolver(files)({ ...file, schemas: file.schemas.filter((schema) => schema.id === id) });
        }
    }

    throw new Error(
        `No GSettings schema directory declares the schema ${id}. Install the package that provides it, or remove it ` +
            "from settingsSchemas in gtkx.config.ts.",
    );
};

/** The specifier an installed schema is imported by: `gsettings:` followed by its id. */
const installedSchemaSpecifier = (id: string): string => `${INSTALLED_SCHEMA_PREFIX}${id}`;

export { INSTALLED_SCHEMA_PREFIX, installedSchemaSpecifier, readInstalledSchema };
