/**
 * The D-Bus name, object path and interface through which the notifications service of a GTKX headless display
 * lists the notifications it shows and acts on them for `@gtkx/testing`. The service keeps this name while a
 * notification daemon owns `org.freedesktop.Notifications` in its place.
 */
const TEST_NOTIFICATIONS_SERVICE = {
    name: "dev.gtkx.TestNotifications",
    path: "/dev/gtkx/TestNotifications",
    interface: "dev.gtkx.TestNotifications",
} as const;

export { TEST_NOTIFICATIONS_SERVICE };
