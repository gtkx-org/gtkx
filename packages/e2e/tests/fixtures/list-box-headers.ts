import type * as Gtk from "@gtkx/gi/gtk";
import type { GtkListBoxProps } from "@gtkx/jsx/gtk";
import { defineBehavior } from "@gtkx/react/config";

declare module "@gtkx/jsx/gtk" {
    interface GtkListBoxProps {
        headerFunc?: Gtk.ListBoxUpdateHeaderFunc | undefined;
    }
}

const listBoxHeaders = defineBehavior<Gtk.ListBox, GtkListBoxProps>({
    update: (list, prev, next) => {
        if (prev.headerFunc !== next.headerFunc) {
            list.setHeaderFunc(next.headerFunc ?? null);
        }

        return ["headerFunc"];
    },
});

export { listBoxHeaders };
