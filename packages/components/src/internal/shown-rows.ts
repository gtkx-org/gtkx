import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { ItemObject } from "../list-model.js";

type ShownRow = {
    object: GObject.Object;
    row: Gtk.TreeListRow | null;
};

type CellSource = {
    getRows: () => Iterable<ShownRow>;
    refreshValues: (changed: ReadonlySet<GObject.Object>) => void;
};

const sources: Set<CellSource> = new Set();
const sections: WeakMap<GObject.Object, ItemObject> = new WeakMap();

function openCells(source: CellSource): () => void {
    sources.add(source);

    return () => {
        sources.delete(source);
    };
}

function notifyValues(changed: ReadonlySet<GObject.Object>): void {
    if (changed.size > 0) {
        for (const source of sources) {
            source.refreshValues(changed);
        }
    }
}

function assignValue<T>(object: ItemObject<T>, value: T): void {
    const target: { value: T } = object;
    target.value = value;
}

function joinSection(object: GObject.Object, section: ItemObject): void {
    sections.set(object, section);
}

function sectionFor(object: GObject.Object): ItemObject | null {
    return sections.get(object) ?? null;
}

function addShownRow(shown: Set<GObject.Object>, { object, row }: ShownRow): void {
    let top = object;
    let parent = row?.getParent() ?? null;
    shown.add(object);

    while (parent !== null) {
        top = parent.getItem() ?? top;
        shown.add(top);
        parent = parent.getParent();
    }

    const section = sectionFor(top);

    if (section !== null) {
        shown.add(section);
    }
}

function findShownObjects(): ReadonlySet<GObject.Object> {
    const shown: Set<GObject.Object> = new Set();

    for (const source of sources) {
        for (const row of source.getRows()) {
            if (!shown.has(row.object)) {
                addShownRow(shown, row);
            }
        }
    }

    return shown;
}

export { assignValue, findShownObjects, joinSection, notifyValues, openCells, sectionFor };
