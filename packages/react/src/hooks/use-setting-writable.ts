import type { SettingsSchema, SettingsSchemaKeys } from "../utils/settings.js";
import { useSettingsScope } from "../components/settings-context.js";
import { useObjectValue } from "./use-object-value.js";

/**
 * Says whether a key of a GSettings schema can be written, re-rendering when that changes. An administrator can lock
 * any key, including those of the app's own schema, and a write to a locked key fails. The instance comes from the
 * nearest `SettingsProvider` rendered above for the same schema and path, as in `useSetting`.
 *
 * `useBindSetting` needs no such check: it makes a widget insensitive while the key it binds cannot be written.
 *
 * @returns `false` while the key is locked, and `true` otherwise.
 * @throws When no `SettingsProvider` for the schema is rendered above, or the installed schema lacks the key.
 * @since 2.15
 * @example
 * const [scheme, setScheme] = useSetting(schema, "color-scheme");
 * const isWritable = useSettingWritable(schema, "color-scheme");
 *
 * return (
 *     <AdwSwitchRow
 *         title="Dark Style"
 *         sensitive={isWritable}
 *         active={scheme === "dark"}
 *         onNotifyActive={(active) => setScheme(active ? "dark" : "default")}
 *     />
 * );
 */
function useSettingWritable<K extends SettingsSchemaKeys>(
    schema: SettingsSchema<K> | Omit<SettingsSchema<K>, "path">,
    key: keyof K & string,
): boolean {
    const { settings } = useSettingsScope(schema);

    return useObjectValue(settings, `writable-changed::${key}`, () => settings.isWritable(key));
}

export { useSettingWritable };
