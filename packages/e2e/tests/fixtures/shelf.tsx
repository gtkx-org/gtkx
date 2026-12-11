import * as Gtk from "@gtkx/gi/gtk";
import type { GtkBoxProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { defineBehavior } from "@gtkx/react/config";
import { registerClass } from "@gtkx/runtime";

class ShelfBase extends Gtk.Box {}

const Shelf = registerClass(ShelfBase, { typeName: "GtkxE2eShelf" });
type Shelf = InstanceType<typeof Shelf>;

const ShelfElement = createElementComponent<GtkBoxProps<Shelf>>("GtkxE2eShelf", Shelf);

const REFUSED_NAME = "refused";

const shelfChildren = defineBehavior<Shelf>({
    attach: (shelf, child) => {
        if (!(child instanceof Gtk.Widget)) {
            return undefined;
        }

        if (child.getName() === REFUSED_NAME) {
            throw new Error(`The shelf refuses a widget named ${REFUSED_NAME}`);
        }

        shelf.append(child);

        return child;
    },
    detach: (shelf, child) => {
        if (child instanceof Gtk.Widget) {
            shelf.remove(child);
        }
    },
});

export { REFUSED_NAME, Shelf, ShelfElement, shelfChildren };
