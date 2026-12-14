/**
 * Records, by C type, that their library hands out only in a `GObject.Value`, as the iterator `wp_metadata_new_iterator`
 * returns yields each `WpMetadataItem`. An application obtains them although no call, field, property or callback
 * names their type, because GIR does not say which type a `GValue` holds.
 */
const VALUE_RECORDS: ReadonlySet<string> = new Set(["WpMetadataItem", "WpPropertiesItem", "WpSettingsItem"]);

export { VALUE_RECORDS };
