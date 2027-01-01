/**
 * Renders React elements as GTK widgets: render roots, portals, and hooks for the application, windows,
 * GObject properties, signals, list models, frames, layout, screen readers, D-Bus and GSettings.
 *
 * @packageDocumentation
 */
import "./bootstrap.js";

export { createElementComponent, type ElementComponent } from "./components/custom-element.js";
export {
    InPortal,
    type InPortalProps,
    OutPortal,
    type OutPortalProps,
    type PortalNode,
    usePortalNode,
} from "./components/portal-node.js";
export { GtkTextViewOverlayChild } from "./components/text-view-overlay-child.js";
export { SettingsProvider, type SettingsProviderProps } from "./components/settings-provider.js";
export { useAfterLayout } from "./hooks/use-after-layout.js";
export { useAnnouncement } from "./hooks/use-announcement.js";
export { useApplication } from "./hooks/use-application.js";
export { useBindSetting } from "./hooks/use-bind-setting.js";
export { useBusName } from "./hooks/use-bus-name.js";
export { useDBusObject } from "./hooks/use-dbus-object.js";
export { useListModelItems } from "./hooks/use-list-model-items.js";
export { useParentWindow } from "./hooks/use-parent-window.js";
export { useProperty } from "./hooks/use-property.js";
export { useSetting } from "./hooks/use-setting.js";
export { useSettingWritable } from "./hooks/use-setting-writable.js";
export { useSignal } from "./hooks/use-signal.js";
export { useTickCallback } from "./hooks/use-tick-callback.js";
export { type RootElement, rootElement } from "./reconciler/root-element.js";
export {
    type CaughtErrorInfo,
    createPortal,
    createRoot,
    flushSync,
    quit,
    relaunch,
    type Root,
    type RootOptions,
} from "./reconciler/root.js";
export type {
    AboutDialogLegalSection,
    AboutDialogLink,
    AboutDialogOtherApp,
    AboutDialogSection,
    ActionAccel,
    AlertDialogResponse,
    CreditSection,
    DragSourceIcon,
    DropTargetSetup,
    GtkTextViewOverlayChildProps,
    LevelBarOffset,
    MainOption,
    MenuItem,
    OverlayChildPosition,
    OverlaySize,
    ScaleMark,
    Style,
    TabExtraDropTarget,
    TextViewOverlayPosition,
    VflConstraints,
} from "./prop-types.js";
export type { AccessibleProps } from "./utils/accessible-props.js";
export {
    lookupSettingsSchema,
    type SettingsSchema,
    type SettingsSchemaOf,
    type TypedSettingsSchema,
} from "./utils/settings.js";
export { readThirdPartyNotices } from "@gtkx/runtime";
