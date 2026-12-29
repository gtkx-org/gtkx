import type * as GLib from "@gtkx/gi/glib";
import * as Gio from "@gtkx/gi/gio";
import { registerClass } from "@gtkx/runtime";
import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, expect, test } from "vitest";
import { expectReleased } from "./helpers/memory.js";

const SCHEMA_ID = "com.gtkx.test.backend";
const PATH = "/com/gtkx/test/backend/";
const applied: [key: string, value: string | null][] = [];

const RecordingBackend = registerClass(
    class extends Gio.SettingsBackend {
        // @ts-expect-error the result includes null only under future.v3NullableReturns
        protected override vfuncRead(): GLib.Variant | null {
            return null;
        }

        protected override vfuncGetWritable(): boolean {
            return true;
        }

        protected override vfuncWriteTree(tree: GLib.Tree, originTag: Gio.SettingsOriginTag | null): boolean {
            const [path, keys, values] = Gio.SettingsBackend.flattenTree(tree);

            applied.push(
                ...keys.map((key, index): [string, string | null] => [path + key, values[index]?.print(false) ?? null]),
            );

            this.changedTree(tree, originTag);

            return true;
        }
    },
    { typeName: "GtkxRecordingSettingsBackend" },
);

test("a settings backend receives applied changes, and GIO releases it with its settings", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "gtkx-settings-backend-"));

    writeFileSync(
        join(dir.path, `${SCHEMA_ID}.gschema.xml`),
        `<schemalist>
            <schema id="${SCHEMA_ID}" path="${PATH}">
                <key name="count" type="i"><default>0</default></key>
                <key name="enabled" type="b"><default>false</default></key>
                <key name="label" type="s"><default>''</default></key>
            </schema>
        </schemalist>`,
    );

    execFileSync("glib-compile-schemas", [dir.path]);
    const schema = Gio.SettingsSchemaSource.newFromDirectory(dir.path, null).lookup(SCHEMA_ID, false);
    assert(schema !== null);

    await expectReleased(() => {
        const backend = new RecordingBackend();
        const settings = Gio.Settings.newFull(schema, backend, null);
        settings.delay();
        settings.setInt("count", 3);
        settings.reset("enabled");
        settings.setString("label", "applied");
        settings.apply();

        return [backend, settings];
    });

    expect(applied).toEqual([
        [`${PATH}count`, "3"],
        [`${PATH}enabled`, null],
        [`${PATH}label`, "'applied'"],
    ]);
});
