import type * as Gtk from "@gtkx/gi/gtk";
import { type Context, createContext, use } from "react";

const ParentWindowContext: Context<Gtk.Window | null> = createContext<Gtk.Window | null>(null);

/**
 * Returns the `Gtk.Window` of the nearest window ancestor. This is `null` on the first render even inside a
 * window, because a window provides itself only once its GObject exists, and stays `null` outside one. The
 * component re-renders when it resolves, so derive from the value rather than reading it once. The lookup follows
 * component ancestry through portals, so a dialog portaled elsewhere still finds the window it is declared in.
 */
const useParentWindow = (): Gtk.Window | null => use(ParentWindowContext);

export { ParentWindowContext, useParentWindow };
