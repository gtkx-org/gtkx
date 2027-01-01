import { letSurfacesOutliveDisplays } from "@gtkx/runtime/internal";

/* TODO: A Wayland surface of GTK 4.22 uses the connection of its display when it is disposed, also once the display
 * has closed. Remove once every GTK release that GTKX supports keeps the connection until the last surface is gone, or
 * GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4203
 */
letSurfacesOutliveDisplays();
