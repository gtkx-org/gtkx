import { basename } from "node:path";
import type { GirNamespace } from "./namespace.js";

/**
 * The manuals GIR libraries publish beside their API documentation, by `Name-Version` identifier. Relative links and
 * images in a library's documentation point to pages and images of its manual.
 */
const LIBRARY_MANUALS: Map<string, string> = new Map([
    ["Adw-1", "https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/"],
    ["GLib-2.0", "https://docs.gtk.org/glib/"],
    ["GModule-2.0", "https://docs.gtk.org/gmodule/"],
    ["GObject-2.0", "https://docs.gtk.org/gobject/"],
    ["GUPnP-1.6", "https://gnome.pages.gitlab.gnome.org/gupnp/docs/"],
    ["Gdk-4.0", "https://docs.gtk.org/gdk4/"],
    ["GdkPixbuf-2.0", "https://docs.gtk.org/gdk-pixbuf/"],
    ["GdkWayland-4.0", "https://docs.gtk.org/gdk4-wayland/"],
    ["GdkX11-4.0", "https://docs.gtk.org/gdk4-x11/"],
    ["Gio-2.0", "https://docs.gtk.org/gio/"],
    ["GioUnix-2.0", "https://docs.gtk.org/gio-unix/"],
    ["Gsk-4.0", "https://docs.gtk.org/gsk4/"],
    ["Gtk-4.0", "https://docs.gtk.org/gtk4/"],
    ["GtkSource-5", "https://gnome.pages.gitlab.gnome.org/gtksourceview/gtksourceview5/"],
    ["Pango-1.0", "https://docs.gtk.org/Pango/"],
    ["Rsvg-2.0", "https://gnome.pages.gitlab.gnome.org/librsvg/Rsvg-2.0/"],
    ["Tracker-3.0", "https://gnome.pages.gitlab.gnome.org/tinysparql/"],
    ["Tsparql-3.0", "https://gnome.pages.gitlab.gnome.org/tinysparql/"],
]);

/** The URL of the manual a namespace's documentation links into, when the library publishes one GTKX knows. */
const manualFor = (namespace: Pick<GirNamespace, "girFile">): string | undefined =>
    LIBRARY_MANUALS.get(basename(namespace.girFile, ".gir"));

export { manualFor };
