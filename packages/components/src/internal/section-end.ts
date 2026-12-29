import * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";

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
