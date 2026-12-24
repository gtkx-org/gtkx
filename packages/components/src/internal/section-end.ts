import * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";

/**
 * Announces a change that starts inside a section and adds rows up to its end or past it as a change of the whole
 * section, while other rows follow. The section's rows keep their objects, so GTK keeps their list items, selection and
 * focus. The handler reaches the model only weakly: a strong reference would keep the model alive after the component
 * unmounts.
 *
 * TODO: GTK before 4.25.1 puts rows added at the end of a section into the next one while that section has no row
 * widgets, and crashes when that section changes. Remove once GTKX requires GTK 4.25.1.
 * https://github.com/gtkx-org/gtkx/issues/2731
 */
function announceWholeSections(model: Gtk.FlattenListModel): void {
    const owner = new WeakRef(model);

    model.connect("items-changed", (position, removed, added) => {
        const sections = owner.deref();
        const end = position + added;

        if (sections === undefined || added === 0 || end === sections.getNItems()) {
            return;
        }

        const [sectionStart, sectionEnd] = sections.getSection(position);
        const before = position - sectionStart;

        if (before > 0 && end >= sectionEnd) {
            GObject.signalStopEmissionByName(sections, "items-changed");
            sections.itemsChanged(sectionStart, before + removed, before + added);
        }
    });
}

export { announceWholeSections };
