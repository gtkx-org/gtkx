const PARAMETER_CLOSURE_SIGNATURES: Map<string, string> = new Map([
    ["g_file_copy_async_with_closures:progress_callback_closure", "Gio.FileProgressCallback"],
    ["g_file_copy_async_with_closures:ready_callback_closure", "Gio.AsyncReadyCallback"],
    ["g_file_move_async_with_closures:progress_callback_closure", "Gio.FileProgressCallback"],
    ["g_file_move_async_with_closures:ready_callback_closure", "Gio.AsyncReadyCallback"],
]);

const PARAMETER_CLOSURE_HANDLERS: Map<string, string> = new Map([
    ["g_bus_own_name_on_connection_with_closures:name_acquired_closure", "Gio.BusNameAcquiredCallback"],
    ["g_bus_own_name_on_connection_with_closures:name_lost_closure", "Gio.BusNameLostCallback"],
    ["g_bus_own_name_with_closures:bus_acquired_closure", "Gio.BusAcquiredCallback"],
    ["g_bus_own_name_with_closures:name_acquired_closure", "Gio.BusNameAcquiredCallback"],
    ["g_bus_own_name_with_closures:name_lost_closure", "Gio.BusNameLostCallback"],
    ["g_bus_watch_name_on_connection_with_closures:name_appeared_closure", "Gio.BusNameAppearedCallback"],
    ["g_bus_watch_name_on_connection_with_closures:name_vanished_closure", "Gio.BusNameVanishedCallback"],
    ["g_bus_watch_name_with_closures:name_appeared_closure", "Gio.BusNameAppearedCallback"],
    ["g_bus_watch_name_with_closures:name_vanished_closure", "Gio.BusNameVanishedCallback"],
    ["g_dbus_connection_register_object_with_closures:method_call_closure", "Gio.DBusInterfaceMethodCallFunc"],
    ["g_dbus_connection_register_object_with_closures:get_property_closure", "Gio.DBusInterfaceGetPropertyFunc"],
    ["g_dbus_connection_register_object_with_closures:set_property_closure", "Gio.DBusInterfaceSetPropertyFunc"],
    ["g_dbus_connection_register_object_with_closures2:method_call_closure", "Gio.DBusInterfaceMethodCallFunc"],
    ["g_dbus_connection_register_object_with_closures2:get_property_closure", "Gio.DBusInterfaceGetPropertyFunc"],
    ["g_dbus_connection_register_object_with_closures2:set_property_closure", "Gio.DBusInterfaceSetPropertyFunc"],
    ["g_settings_bind_with_mapping_closures:get_mapping", "Gio.SettingsBindGetMapping"],
    ["g_settings_bind_with_mapping_closures:set_mapping", "Gio.SettingsBindSetMapping"],
]);

export { PARAMETER_CLOSURE_HANDLERS, PARAMETER_CLOSURE_SIGNATURES };
