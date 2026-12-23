import type * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";

/** Where a section is among the sections of its list. */
type SectionPlace = {
    hasNext: boolean;
};

/**
 * Creates the place of a section whose rows `model` holds. While another section follows it, a change that adds rows at
 * its end is announced as a change of the whole section, before the models around it hear of it. The section's rows
 * keep their objects, so GTK keeps their list items, selection and focus. The handler reaches the model only weakly: a
 * strong reference would keep the model alive after the component unmounts.
 *
 * TODO: GTK before 4.25.1 puts rows added at the end of a section into the next one while that section has no row
 * widgets, and crashes when that section changes. Remove once GTKX requires GTK 4.25.1.
 * https://github.com/gtkx-org/gtkx/issues/2731
 */
function placeSection(model: Gio.ListModel): SectionPlace {
    const place: SectionPlace = { hasNext: false };
    const owner = new WeakRef(model);

    model.connect("items-changed", (position, removed, added) => {
        const section = owner.deref();

        if (section === undefined || !place.hasNext || position === 0 || added === 0) {
            return;
        }

        const rows = section.getNItems();

        if (position + added === rows) {
            GObject.signalStopEmissionByName(section, "items-changed");
            section.itemsChanged(0, rows - added + removed, rows);
        }
    });

    return place;
}

/** Updates the places of a list's sections once their order changes. */
function orderSections(places: readonly SectionPlace[]): void {
    for (const [index, place] of places.entries()) {
        place.hasNext = index < places.length - 1;
    }
}

export { orderSections, placeSection, type SectionPlace };
