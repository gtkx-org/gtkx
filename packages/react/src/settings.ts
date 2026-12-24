/**
 * Typed reads and writes of GSettings keys for code outside components. Importing it opens no display, so commands that
 * run without one can use it.
 *
 * @packageDocumentation
 */
export {
    lookupSettingsSchema,
    readSetting,
    type SettingsSchema,
    type TypedSettingsSchema,
    writeSetting,
} from "./utils/settings.js";
