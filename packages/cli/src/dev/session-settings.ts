import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { registerClass } from "@gtkx/runtime";
import { writeAtomically } from "@gtkx/utils";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BACKEND_NAME = "gtkx-session";
const VALUES_PATH = join(GLib.getUserRuntimeDir(), "settings.json");

const readValues = (): Map<string, string> =>
    new Map(
        existsSync(VALUES_PATH)
            ? Object.entries(JSON.parse(readFileSync(VALUES_PATH, "utf8")) as Record<string, string>)
            : [],
    );

const storedValues = readValues();

const storeValue = (key: string, value: GLib.Variant | null): void => {
    if (value === null) {
        storedValues.delete(key);
    } else {
        storedValues.set(key, value.print(true));
    }
};

const saveValues = (): void => {
    writeAtomically(VALUES_PATH, JSON.stringify(Object.fromEntries(storedValues)));
};

const SessionSettingsBackend = registerClass(
    class extends Gio.SettingsBackend {
        protected override vfuncRead(key: string, _type: GLib.VariantType, isDefault: boolean): GLib.Variant {
            const text = isDefault ? undefined : storedValues.get(key);
            const value = text === undefined ? null : GLib.Variant.parse(null, text);

            return value as GLib.Variant;
        }

        protected override vfuncGetWritable(): boolean {
            return true;
        }

        protected override vfuncWrite(key: string, value: GLib.Variant, tag: Gio.SettingsOriginTag | null): boolean {
            storeValue(key, value);
            saveValues();
            this.changed(key, tag);

            return true;
        }

        protected override vfuncWriteTree(tree: GLib.Tree, tag: Gio.SettingsOriginTag | null): boolean {
            const [path, keys, values] = Gio.SettingsBackend.flattenTree(tree);

            for (const [index, key] of keys.entries()) {
                storeValue(path + key, values[index] ?? null);
            }

            saveValues();
            this.changedTree(tree, tag);

            return true;
        }

        protected override vfuncReset(key: string, tag: Gio.SettingsOriginTag | null): void {
            storeValue(key, null);
            saveValues();
            this.changed(key, tag);
        }
    },
    { typeName: "GtkxSessionSettingsBackend" },
);

const keepSettingsForSession = (): void => {
    Gio.memorySettingsBackendNew();
    Gio.IOExtensionPoint.implement("gsettings-backend", SessionSettingsBackend, BACKEND_NAME, 0);
    process.env.GSETTINGS_BACKEND = BACKEND_NAME;
    Gio.SettingsBackend.getDefault();
    process.env.GSETTINGS_BACKEND = "memory";
};

export { keepSettingsForSession };
