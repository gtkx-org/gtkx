import { sourceStringLiteral } from "@gtkx/utils";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { declaredNames, type GirNamespace, namespaceDirectory } from "../../gir/namespace.js";

type Override = {
    module: string;
    exports: "*" | string[];
    needsBootstrap?: boolean;
    interfaces?: Record<string, string>;
    requires?: string;
};

type InterfaceExtension = {
    module: string;
    name: string;
};

const OVERRIDES: Record<string, Override[]> = {
    adw: [
        { module: "application", exports: ["Application"], needsBootstrap: true },
        { module: "sidebar", exports: "*", needsBootstrap: true, requires: "Sidebar" },
        { module: "combo-row", exports: "*", needsBootstrap: true },
        { module: "tab-bar", exports: "*", needsBootstrap: true },
        { module: "tab-thumbnail", exports: [], needsBootstrap: true },
        { module: "tab-view", exports: [], needsBootstrap: true },
        { module: "breakpoint-bin", exports: [], needsBootstrap: true },
        { module: "pages", exports: [], needsBootstrap: true },
    ],
    gdk: [
        { module: "content-deserializer", exports: [], needsBootstrap: true },
        { module: "content-serializer", exports: ["contentSerializeAsync"], needsBootstrap: true },
        { module: "display", exports: [], needsBootstrap: true },
        { module: "event-sequence", exports: [], needsBootstrap: true },
        { module: "surface", exports: [], needsBootstrap: true },
        { module: "texture", exports: [], needsBootstrap: true },
    ],
    gdkpixbuf: [{ module: "pixbuf", exports: [], needsBootstrap: true }],
    ges: [{ module: "pipeline", exports: [], needsBootstrap: true }],
    gio: [
        { module: "action-map", exports: ["type ActionEntryObj"], interfaces: { ActionMap: "extendActionMap" } },
        {
            module: "application",
            exports: ["Application"],
            needsBootstrap: true,
        },
        { module: "async-iteration", exports: [], needsBootstrap: true },
        { module: "dbus-error", exports: ["DBusError", "dbusErrorStripRemoteError"] },
        { module: "dbus-node-info", exports: ["DBusNodeInfo"], needsBootstrap: true },
        {
            module: "dbus",
            exports: [
                "createDBusProxy",
                "type DBusCallOptions",
                "type DBusControlledProperties",
                "type DBusExportedObject",
                "type DBusImplementation",
                "type DBusInterfaceName",
                "type DBusInterfaceProxy",
                "type DBusProxyOptions",
                "exportDBusObject",
            ],
        },
        {
            module: "initable",
            exports: [],
            interfaces: { AsyncInitable: "extendInitable", Initable: "extendInitable" },
        },
        { module: "list-model", exports: [], needsBootstrap: true, interfaces: { ListModel: "extendListModel" } },
        { module: "settings", exports: ["Settings"], needsBootstrap: true },
        { module: "settings-backend", exports: ["SettingsBackend"], needsBootstrap: true },
    ],
    glib: [
        { module: "bytes", exports: [], needsBootstrap: true },
        { module: "error", exports: ["Error", "type ErrorConstructor"], needsBootstrap: true },
        { module: "hmac", exports: [], needsBootstrap: true },
        { module: "log-writer", exports: ["logSetWriterDefault", "logSetWriterFunc"] },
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
        { module: "param-spec", exports: ["ParamSpec", "paramSpecJsobject"], needsBootstrap: true },
        { module: "param-spec-getters", exports: "*", needsBootstrap: true },
        { module: "value", exports: "*", needsBootstrap: true },
    ],
    gsk: [{ module: "transform", exports: [], needsBootstrap: true }],
    gst: [
        { module: "child-proxy", exports: [], interfaces: { ChildProxy: "extendChildProxy" } },
        { module: "device-monitor", exports: [], needsBootstrap: true },
        { module: "toc", exports: [], needsBootstrap: true },
    ],
    gstsdp: [
        { module: "sdp-message", exports: [], needsBootstrap: true },
        { module: "sdp-elements", exports: [], needsBootstrap: true },
    ],
    gtk: [
        { module: "accessible", exports: [], needsBootstrap: true, interfaces: { Accessible: "extendAccessible" } },
        { module: "application", exports: ["Application"], needsBootstrap: true },
        { module: "button-group", exports: [], needsBootstrap: true },
        { module: "constraint-layout", exports: [], needsBootstrap: true },
        { module: "dialog-error", exports: ["DialogError"] },
        { module: "directory-list", exports: [], needsBootstrap: true },
        { module: "disposed-widgets", exports: [], needsBootstrap: true },
        { module: "dragged-widget", exports: [], needsBootstrap: true },
        { module: "editable", exports: [], needsBootstrap: true },
        { module: "file-chooser", exports: [], interfaces: { FileChooser: "extendFileChooser" } },
        { module: "file-chooser-widget", exports: [], needsBootstrap: true },
        { module: "flow-box-child", exports: [], needsBootstrap: true },
        { module: "im-context", exports: [], needsBootstrap: true },
        { module: "list-anchor", exports: [], needsBootstrap: true },
        { module: "menu-section-box", exports: [], needsBootstrap: true },
        { module: "pages", exports: [], needsBootstrap: true },
        { module: "print-operation", exports: [], needsBootstrap: true },
        { module: "recent-manager", exports: ["type RecentDataObj"], needsBootstrap: true },
        { module: "request-owner", exports: [], needsBootstrap: true },
        {
            module: "row-content",
            exports: ["treeCreateRowDragContent"],
            interfaces: { TreeDragSource: "extendTreeDragSource" },
        },
        { module: "snapshot", exports: [], needsBootstrap: true },
        { module: "svg", exports: [], needsBootstrap: true, requires: "Svg" },
        { module: "tree-view", exports: [], needsBootstrap: true },
        { module: "widget-class", exports: ["WidgetClass"], needsBootstrap: true },
        { module: "text-view", exports: "*", needsBootstrap: true },
        { module: "window", exports: [], needsBootstrap: true },
    ],
    pango: [{ module: "layout-line", exports: [], needsBootstrap: true }],
    webkit: [{ module: "print-operation", exports: [], needsBootstrap: true }],
};

const WRITABLE_SHARED_FIELDS: Record<string, Record<string, string[]>> = {
    gst: {
        Buffer: ["pts", "dts", "duration", "offset", "offset_end"],
    },
    gstvideo: {
        VideoCodecFrame: ["pts", "dts", "duration"],
    },
};

/* TODO: Return null from these when their call is skipped once every supported GTK checks the result.
 * https://github.com/gtkx-org/gtkx/issues/3539
 */
const REQUIRED_VFUNC_RETURNS: Record<string, Record<string, string[]>> = {
    gtk: {
        AccessibleInterface: ["get_at_context"],
        AccessibleTextInterface: ["get_contents"],
    },
};

const UNION_MEMBER_TAGS: Record<string, Record<string, Record<string, string[]>>> = {
    gdk: {
        Event: {
            expose: ["expose", "damage"],
            visibility: ["visibility_notify"],
            motion: ["motion_notify"],
            button: ["button_press", "2button_press", "3button_press", "button_release"],
            touch: ["touch_begin", "touch_update", "touch_end", "touch_cancel"],
            scroll: ["scroll"],
            key: ["key_press", "key_release"],
            crossing: ["enter_notify", "leave_notify"],
            focus_change: ["focus_change"],
            configure: ["configure"],
            property: ["property_notify"],
            selection: ["selection_clear", "selection_request", "selection_notify"],
            owner_change: ["owner_change"],
            proximity: ["proximity_in", "proximity_out"],
            dnd: ["drag_enter", "drag_leave", "drag_motion", "drag_status", "drop_start", "drop_finished"],
            window_state: ["window_state"],
            setting: ["setting"],
            grab_broken: ["grab_broken"],
            touchpad_swipe: ["touchpad_swipe"],
            touchpad_pinch: ["touchpad_pinch"],
            pad_button: ["pad_button_press", "pad_button_release"],
            pad_axis: ["pad_ring", "pad_strip"],
            pad_group_mode: ["pad_group_mode"],
        },
    },
    poppler: {
        Action: {
            goto_dest: ["goto_dest"],
            goto_remote: ["goto_remote"],
            launch: ["launch"],
            uri: ["uri"],
            named: ["named"],
            movie: ["movie"],
            rendition: ["rendition"],
            ocg_state: ["ocg_state"],
            javascript: ["javascript"],
            reset_form: ["reset_form"],
        },
    },
};

const OVERRIDES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "overrides");

const namespaceOverrides = (namespace: GirNamespace): Override[] =>
    (OVERRIDES[namespaceDirectory(namespace)] ?? []).filter(
        ({ requires }) => requires === undefined || declaredNames(namespace).has(requires),
    );

const overrideModulePath = (directory: string, module: string): string =>
    join(OVERRIDES_ROOT, directory, "overrides", `${module}.ts`);

const overrideIndexPath = (directory: string): string => join(OVERRIDES_ROOT, directory, "index.ts");

const writableSharedFields = (directory: string, recordName: string): readonly string[] =>
    WRITABLE_SHARED_FIELDS[directory]?.[recordName] ?? [];

const isVfuncReturnRequired = (directory: string, structName: string, vfuncName: string): boolean =>
    REQUIRED_VFUNC_RETURNS[directory]?.[structName]?.includes(vfuncName) ?? false;

const unionMemberTags = (directory: string, unionName: string): Readonly<Record<string, readonly string[]>> =>
    UNION_MEMBER_TAGS[directory]?.[unionName] ?? {};

const overrideImportPath = (override: Override): string => sourceStringLiteral(`./overrides/${override.module}.js`);

const renderOverrideImports = (namespace: GirNamespace): string[] =>
    namespaceOverrides(namespace)
        .filter((override) => override.needsBootstrap === true)
        .map((override) => `import ${overrideImportPath(override)};`);

const renderOverrideExports = (namespace: GirNamespace): string[] =>
    namespaceOverrides(namespace)
        .filter((override) => override.exports === "*" || override.exports.length > 0)
        .map((override) => {
            const exports = override.exports === "*" ? "*" : `{ ${override.exports.join(", ")} }`;

            return `export ${exports} from ${overrideImportPath(override)};`;
        });

const interfaceExtension = (namespace: GirNamespace, className: string): InterfaceExtension | undefined => {
    for (const override of namespaceOverrides(namespace)) {
        const name = override.interfaces?.[className];

        if (name !== undefined) {
            return { module: `./overrides/${override.module}.js`, name };
        }
    }

    return undefined;
};

export {
    interfaceExtension,
    isVfuncReturnRequired,
    namespaceOverrides,
    overrideIndexPath,
    overrideModulePath,
    renderOverrideExports,
    renderOverrideImports,
    unionMemberTags,
    writableSharedFields,
};
