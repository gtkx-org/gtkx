import { type Tree, Variant } from "@gtkx/gi/glib";
import type { WrapperClass } from "@gtkx/runtime";
import { t } from "@gtkx/runtime/internal";
import { type $SettingsBackend, SettingsBackend as GeneratedSettingsBackend } from "../gio.js";

type SettingsBackend = GeneratedSettingsBackend;

const LIBRARY = "libgobject-2.0.so.0,libglib-2.0.so.0";

const foreachEntry = t.fn(LIBRARY, "g_tree_foreach", () => ({
    args: [
        {
            type: t.boxed("GTree", {
                ownership: "borrowed",
                sharedLibrary: LIBRARY,
                getTypeFnName: "g_tree_get_type",
            }),
            isRequired: true,
        },
        {
            type: t.callback(
                [
                    t.string("borrowed"),
                    t.fundamental(LIBRARY, "g_variant_ref_sink", "g_variant_unref", {
                        ownership: "borrowed",
                        typeName: "GVariant",
                        fallbackClass: () => Variant,
                    }),
                    t.buffer,
                ],
                t.boolean,
                { name: "GLib.TraverseFunc", hasUserData: true, userDataIndex: 2, scope: "call" },
            ),
            isRequired: true,
        },
    ],
    returns: t.void,
}));

const { flattenTree } = GeneratedSettingsBackend;

/* GIR declares the values terminated by NULL, but a key that is reset holds NULL among them. */
const flattenChanges = (tree: Tree): [path: string, keys: string[], values: (Variant | null)[]] => {
    const [path, keys] = flattenTree(tree);
    const values: (Variant | null)[] = [];
    foreachEntry(tree, (_key: string, value: Variant | null) => {
        values.push(value);

        return false;
    });

    return [path, keys, values];
};

/**
 * Stores the values of `Gio.Settings` where a subclass decides, such as in a file format of the app's own. Pass an
 * instance to `Gio.Settings.newWithBackend` or `Gio.Settings.newFull`.
 *
 * A subclass should override `vfuncRead`, `vfuncGetWritable`, `vfuncWrite`, `vfuncWriteTree` and `vfuncReset`: GIO calls
 * them without checking that the subclass has them. Each write must announce what it changed with `changed`,
 * `keysChanged`, `pathChanged` or `changedTree`, and pass on the origin tag it received. `vfuncRead` returns `null` for a
 * key without a value, which its type includes only under `future.v3NullableReturns` or `future.v3UseGlitter`.
 *
 * @example
 * class MapBackendBase extends Gio.SettingsBackend {
 *     stored = new Map<string, GLib.Variant>();
 *
 *     protected override vfuncRead(key: string, _type: GLib.VariantType, isDefault: boolean): GLib.Variant | null {
 *         return isDefault ? null : (this.stored.get(key) ?? null);
 *     }
 *
 *     protected override vfuncGetWritable(): boolean {
 *         return true;
 *     }
 *
 *     protected override vfuncWrite(key: string, value: GLib.Variant, tag: Gio.SettingsOriginTag | null): boolean {
 *         this.stored.set(key, value);
 *         this.changed(key, tag);
 *         return true;
 *     }
 *
 *     protected override vfuncWriteTree(tree: GLib.Tree, tag: Gio.SettingsOriginTag | null): boolean {
 *         const [path, keys, values] = Gio.SettingsBackend.flattenTree(tree);
 *         for (const [index, key] of keys.entries()) {
 *             const value = values[index];
 *             if (value) this.stored.set(path + key, value);
 *             else this.stored.delete(path + key);
 *         }
 *         this.changedTree(tree, tag);
 *         return true;
 *     }
 *
 *     protected override vfuncReset(key: string, tag: Gio.SettingsOriginTag | null): void {
 *         this.stored.delete(key);
 *         this.changed(key, tag);
 *     }
 * }
 * const MapBackend = registerClass(MapBackendBase);
 */
const SettingsBackend: WrapperClass<
    Omit<typeof $SettingsBackend, "flattenTree">,
    SettingsBackend,
    abstract new () => SettingsBackend
> & {
    /**
     * Lists the changes that `vfuncWriteTree` receives: the longest path that all changed keys share, each key's name
     * relative to it, and in the same order each key's new value, or `null` for a key that is reset.
     *
     * @param tree the changes
     * @returns the shared path, the relative key names and their values
     * @since 2.26
     */
    flattenTree: typeof flattenChanges;
} = Object.assign(GeneratedSettingsBackend, { flattenTree: flattenChanges });

export { SettingsBackend };
