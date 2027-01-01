import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { registerClass } from "@gtkx/runtime";
import { createTypeNameFactory } from "./unique-name.js";

const uniqueName = createTypeNameFactory("_");

class TextBackendBase extends Gio.SettingsBackend {
    stored = new Map<string, string>();
    locked = new Set<string>();

    protected override vfuncRead(key: string, type: GLib.VariantType, isDefault: boolean): GLib.Variant {
        const text = isDefault ? undefined : this.stored.get(key);
        const value = text === undefined ? null : GLib.Variant.parse(type, text);

        return value as GLib.Variant;
    }

    protected override vfuncGetWritable(key: string): boolean {
        return !this.locked.has(key);
    }

    protected override vfuncWrite(key: string, value: GLib.Variant, originTag: Gio.SettingsOriginTag | null): boolean {
        this.stored.set(key, value.print(false));
        this.changed(key, originTag);

        return true;
    }

    protected override vfuncWriteTree(tree: GLib.Tree, originTag: Gio.SettingsOriginTag | null): boolean {
        const [path, keys, values] = Gio.SettingsBackend.flattenTree(tree);

        for (const [index, key] of keys.entries()) {
            const value = values[index] ?? null;

            if (value === null) {
                this.stored.delete(path + key);
            } else {
                this.stored.set(path + key, value.print(false));
            }
        }

        this.changedTree(tree, originTag);

        return true;
    }

    protected override vfuncReset(key: string, originTag: Gio.SettingsOriginTag | null): void {
        this.stored.delete(key);
        this.changed(key, originTag);
    }
}

const TextBackend = registerClass(TextBackendBase, { typeName: uniqueName("GtkxTextSettingsBackend") });

export { TextBackend };
