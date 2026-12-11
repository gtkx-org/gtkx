import { sourceStringLiteral } from "@gtkx/utils";

type Override = {
    module: string;
    exports: "*" | string[];
    needsBootstrap?: boolean;
    interfaces?: Record<string, string>;
};

type InterfaceExtension = {
    module: string;
    name: string;
};

const OVERRIDES: Record<string, Override[]> = {
    adw: [
        { module: "application", exports: ["Application"], needsBootstrap: true },
        { module: "sidebar", exports: "*", needsBootstrap: true },
        { module: "combo-row", exports: "*", needsBootstrap: true },
        { module: "tab-bar", exports: "*", needsBootstrap: true },
        { module: "breakpoint-bin", exports: [], needsBootstrap: true },
    ],
    gdk: [
        { module: "content-deserializer", exports: [], needsBootstrap: true },
        { module: "texture", exports: [], needsBootstrap: true },
    ],
    gdkpixbuf: [{ module: "pixbuf", exports: [], needsBootstrap: true }],
    gio: [
        { module: "action-map", exports: ["type ActionEntryObj"], interfaces: { ActionMap: "extendActionMap" } },
        {
            module: "application",
            exports: ["Application"],
            needsBootstrap: true,
        },
        { module: "async-iteration", exports: [], needsBootstrap: true },
        {
            module: "dbus",
            exports: [
                "createDBusProxy",
                "type DBusCallOptions",
                "type DBusExportedObject",
                "type DBusImplementation",
                "type DBusInterfaceName",
                "type DBusInterfaceProxy",
                "type DBusProxyOptions",
                "exportDBusObject",
            ],
        },
        { module: "list-model", exports: [], needsBootstrap: true, interfaces: { ListModel: "extendListModel" } },
        { module: "settings", exports: ["Settings"], needsBootstrap: true },
    ],
    glib: [
        { module: "bytes", exports: [], needsBootstrap: true },
        { module: "error", exports: ["Error", "type ErrorConstructor"], needsBootstrap: true },
        { module: "hmac", exports: [], needsBootstrap: true },
        { module: "regex", exports: [], needsBootstrap: true },
        {
            module: "variant",
            exports: [
                "type RecursiveVariantValue",
                "type ShallowVariantValue",
                "Variant",
                "type VariantByteArray",
                "type VariantConstructor",
                "type VariantInput",
                "type VariantValue",
            ],
            needsBootstrap: true,
        },
    ],
    gobject: [
        { module: "object", exports: "*", needsBootstrap: true },
        { module: "object-class", exports: ["ObjectClass"] },
        { module: "param-spec", exports: ["ParamSpec"], needsBootstrap: true },
        { module: "param-spec-getters", exports: "*", needsBootstrap: true },
        { module: "value", exports: "*", needsBootstrap: true },
    ],
    gsk: [{ module: "transform", exports: [], needsBootstrap: true }],
    gtk: [
        { module: "accessible", exports: [], needsBootstrap: true, interfaces: { Accessible: "extendAccessible" } },
        { module: "application", exports: ["Application"], needsBootstrap: true },
        { module: "dialog-error", exports: ["DialogError"] },
        { module: "editable", exports: [], needsBootstrap: true },
        { module: "list-anchor", exports: [], needsBootstrap: true },
        { module: "notebook", exports: [], needsBootstrap: true },
        { module: "recent-manager", exports: ["type RecentDataObj"], needsBootstrap: true },
        { module: "widget-class", exports: ["WidgetClass"], needsBootstrap: true },
        { module: "text-view", exports: "*", needsBootstrap: true },
        { module: "window", exports: [], needsBootstrap: true },
    ],
};

/**
 * The fields of reference-counted records that stay writable, by namespace directory and record: their library
 * documents them as the caller's to set and offers no function that sets them. Applications and elements set a
 * buffer's timestamps and offsets (https://gstreamer.freedesktop.org/documentation/gstreamer/gstbuffer.html), and
 * codec subclasses provide their frames' timestamps
 * (https://gstreamer.freedesktop.org/documentation/video/gstvideodecoder.html).
 */
const WRITABLE_SHARED_FIELDS: Record<string, Record<string, string[]>> = {
    gst: {
        Buffer: ["pts", "dts", "duration", "offset", "offset_end"],
    },
    gstvideo: {
        VideoCodecFrame: ["pts", "dts", "duration"],
    },
};

const namespaceOverrides = (directory: string): Override[] => OVERRIDES[directory] ?? [];

/** The fields of a reference-counted record that its library documents as the caller's to set. */
const writableSharedFields = (directory: string, recordName: string): readonly string[] =>
    WRITABLE_SHARED_FIELDS[directory]?.[recordName] ?? [];

const overrideImportPath = (override: Override): string => sourceStringLiteral(`./overrides/${override.module}.js`);

const renderOverrideImports = (directory: string): string[] =>
    namespaceOverrides(directory)
        .filter((override) => override.needsBootstrap === true)
        .map((override) => `import ${overrideImportPath(override)};`);

const renderOverrideExports = (directory: string): string[] =>
    namespaceOverrides(directory)
        .filter((override) => override.exports === "*" || override.exports.length > 0)
        .map((override) => {
            const exports = override.exports === "*" ? "*" : `{ ${override.exports.join(", ")} }`;

            return `export ${exports} from ${overrideImportPath(override)};`;
        });

const interfaceExtension = (directory: string, className: string): InterfaceExtension | undefined => {
    for (const override of namespaceOverrides(directory)) {
        const name = override.interfaces?.[className];

        if (name !== undefined) {
            return { module: `./overrides/${override.module}.js`, name };
        }
    }

    return undefined;
};

export { interfaceExtension, namespaceOverrides, renderOverrideExports, renderOverrideImports, writableSharedFields };
