import type * as Gtk from "@gtkx/gi/gtk";
import { type Context, createContext, use } from "react";

const ApplicationContext: Context<Gtk.Application | null> = createContext<Gtk.Application | null>(null);

/**
 * Returns the `Gtk.Application` provided by the nearest application element, normally `AdwApplication`.
 *
 * While the application quits, the cleanup of a `useLayoutEffect` below that element still finds the windows in
 * `getWindows()`. The cleanup of a `useEffect` runs after React has removed them.
 *
 * @throws When no application element is rendered above.
 */
const useApplication = (): Gtk.Application => {
    const context = use(ApplicationContext);

    if (!context) {
        throw new Error("useApplication must be called within an application element");
    }

    return context;
};

export { ApplicationContext, useApplication };
