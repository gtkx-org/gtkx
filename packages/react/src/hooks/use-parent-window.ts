import * as Gtk from "@gtkx/gi/gtk";
import { type Context, createContext, use } from "react";
import { useProperty } from "./use-property.js";

/** The nearest window: `undefined` outside one, and `null` until it exists or while no `OutPortal` shows the content. */
type ParentWindow = Gtk.Window | null | undefined;

const ParentWindowContext: Context<ParentWindow> = createContext<ParentWindow>(undefined);

const useRootWindow = (widget: Gtk.Widget | null | undefined): Gtk.Window | null => {
    const root = useProperty(widget, "root");

    return root instanceof Gtk.Window ? root : null;
};

/**
 * Returns the `Gtk.Window` of the nearest window ancestor. This is `null` on the first render even inside a
 * window, because a window provides itself only once its GObject exists, and stays `null` outside one. The
 * component re-renders when it resolves, so derive from the value rather than reading it once. The lookup follows
 * component ancestry through portals, so a dialog portaled elsewhere still finds the window it is declared in.
 */
const useParentWindow = (): Gtk.Window | null => use(ParentWindowContext) ?? null;

export { type ParentWindow, ParentWindowContext, useParentWindow, useRootWindow };
