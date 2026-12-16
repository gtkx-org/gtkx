import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Gio from "@gtkx/gi/gio";
import { assert, expect, test } from "vitest";

const SCHEMA_ID = "com.gtkx.test.checked";
const LABEL = "ABCD";

const compileSchema = (dir: string): void => {
    writeFileSync(
        join(dir, `${SCHEMA_ID}.gschema.xml`),
        `<schemalist>
            <schema id="${SCHEMA_ID}">
                <key name="label" type="s"><default>'${LABEL}'</default></key>
            </schema>
        </schemalist>`,
    );
    execFileSync("glib-compile-schemas", [dir]);
};

const unterminateLabel = (dir: string): void => {
    const path = join(dir, "gschemas.compiled");
    const compiled = readFileSync(path);
    compiled[compiled.indexOf(`${LABEL}\0`) + LABEL.length] = 0x45;
    writeFileSync(path, compiled);
};

const defaultLabel = (source: Gio.SettingsSchemaSource): [string, number] => {
    const schema = source.lookup(SCHEMA_ID, false);
    assert(schema !== null);

    return schema.getKey("label").getDefaultValue().getString();
};

test("a schema source reads defaults in normal form", () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "gtkx-schema-source-"));
    compileSchema(dir.path);

    expect(defaultLabel(Gio.SettingsSchemaSource.newFromDirectory(dir.path, null))).toEqual([LABEL, LABEL.length]);
});

test("a schema source reads a default that is not in normal form as its type's default", () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "gtkx-schema-source-"));
    compileSchema(dir.path);
    unterminateLabel(dir.path);

    expect(defaultLabel(Gio.SettingsSchemaSource.newFromDirectory(dir.path, null))).toEqual(["", 0]);
    expect(defaultLabel(Gio.SettingsSchemaSource.newFromDirectory(dir.path, null, true))).toEqual(["", 0]);
});
