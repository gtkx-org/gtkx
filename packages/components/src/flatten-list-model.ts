import type * as GObject from "@gtkx/gi/gobject";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { useLatestRef } from "@gtkx/react/internal";
import { useLayoutEffect, useState } from "react";
import type { FlattenListModelOptions, ItemKey } from "./types.js";
import { announceValues, type Announcer, announcingSplices, createAnnouncer } from "./internal/announcer.js";
import { announceWholeSections } from "./internal/section-end.js";
import { findSection, type SectionList, spliceSections } from "./internal/section-store.js";
import { notifyValues } from "./internal/shown-rows.js";
import {
    applyItems,
    assignValue,
    createListModel,
    findRenewedPositions,
    type ItemObject,
    ItemObjectClass,
    type ListModelStore,
    toKeyedRows,
} from "./list-model.js";

type Section<S, T> = {
    object: ItemObject<S>;
    model: ListModelStore<T>;
};

type FlattenState<S, T> = {
    store: Gio.ListStore;
    model: Gtk.FlattenListModel;
    announcer: Announcer;
    source: readonly S[];
    list: SectionList<Section<S, T>>;
};

const NO_ITEMS: readonly never[] = [];

function createSection<S, T>(key: ItemKey, section: S, options: FlattenListModelOptions<S, T>): Section<S, T> {
    const object = new ItemObjectClass(key, section);
    const model = createListModel(options.getItems(section), options.itemKey);
    model.section = object;

    return { object, model };
}

function takeRenewedPositions<S, T>(sections: readonly Section<S, T>[]): number[] {
    let offset = 0;

    return sections.flatMap(({ model }) => {
        const start = offset;
        const positions = findRenewedPositions(model).map((position) => start + position);
        model.renewed = [];
        offset += model.current.keys.length;

        return positions;
    });
}

function applySections<S, T>(
    state: FlattenState<S, T>,
    source: readonly S[],
    options: FlattenListModelOptions<S, T>,
): void {
    if (source === state.source) {
        return;
    }

    const { list: previous } = state;
    const changed: Set<GObject.Object> = new Set();
    const { keys, positions } = toKeyedRows(source.map((section, index) => options.key(section, index)));

    const sections = keys.map(
        (key, index) => findSection(previous, key) ?? createSection(key, source[index] as S, options),
    );

    const list = { sections, keys, positions };

    announcingSplices(state.announcer, (change) => {
        spliceSections(previous, list, change, {
            store: state.store,
            getModel: ({ model }) => model,
            getObject: ({ object }) => object,
            getSize: ({ model }) => model.current.keys.length,
            sync: (index, changeRows) => {
                const { object, model } = sections[index] as Section<S, T>;
                const section = source[index] as S;

                if (!Object.is(object.value, section)) {
                    assignValue(object, section);
                    applyItems(model, options.getItems(section), options.itemKey, changeRows);
                    changed.add(object);
                }
            },
            empty: ({ model }, changeRows) => {
                applyItems(model, NO_ITEMS, options.itemKey, changeRows);
            },
            renew: (index) => {
                const section = createSection(keys[index] as ItemKey, source[index] as S, options);
                sections[index] = section;

                return section;
            },
        });

        change.later(() => {
            announceValues(state.model, takeRenewedPositions(sections));
        });
    });

    state.source = source;
    state.list = list;
    notifyValues(changed);
}

function createFlatten<S, T>(source: readonly S[], options: FlattenListModelOptions<S, T>): FlattenState<S, T> {
    const store = Gio.ListStore.new(Gio.ListModel);
    const model = Gtk.FlattenListModel.new(store);

    const state: FlattenState<S, T> = {
        store,
        model,
        announcer: createAnnouncer(model),
        source: [],
        list: { sections: [], keys: [], positions: new Map() },
    };

    announceWholeSections(model);
    applySections(state, source, options);

    return state;
}

/**
 * Returns a `Gtk.FlattenListModel` with one section per entry of `sections`, for a list view's or column view's `model`
 * or a selection model around it. Each section holds the items `getItems` returns, as a model from
 * {@link useListModel} would, and the flattened model is a `Gtk.SectionModel`, so a `headerFactory` from
 * {@link useHeaderFactory} renders one header per section that has items.
 *
 * The model is created once per component and never changes. It holds the first array before the first commit, and
 * takes a later array in a layout effect of the commit that rendered it. A section keeps its place in the model while
 * its key stays in the array, and a section that is no longer `Object.is`-equal to the previous one under its key
 * takes the items `getItems` returns for it: only the rows that changed are spliced, and the header bound to the
 * section renders again. Changes close to each other emit one `items-changed`, as those of {@link useListModel} do, also
 * when they are in different sections, so a filter does not fill the view once for each section. Rows added at the end
 * of a section that another one follows splice the whole section, whose other rows keep their list items, selection and
 * focus, because the system's GTK before 4.25.1 can crash otherwise. A section that moves is spliced with the sections it crosses,
 * as a moved item of {@link useListModel} is, so GTK keeps its rows, their selection and focus. When that splice spans
 * more than 4,096 rows, it is emitted in parts of one section or up to 4,096 rows instead, and the rows of a section
 * that moves to another part lose their list items, selection and focus. A section that moves to an earlier part also
 * gets new objects.
 *
 * The model reads the arrays by position after the commit, so pass new arrays for a change rather than mutating them.
 *
 * @param sections The sections, in order.
 * @param options `key` returns the key of a section, `getItems` its items, and `itemKey` the key of an item.
 * @returns The model.
 * @throws In development, when two sections, or two items of a section, have the same key. In production, each of them
 * has a place of its own, as in a model from {@link useListModel}.
 */
function useFlattenListModel<S, T>(
    sections: readonly S[],
    options: FlattenListModelOptions<S, T>,
): Gtk.FlattenListModel {
    const latest = useLatestRef(options);
    const [state] = useState(() => createFlatten(sections, options));

    useLayoutEffect(() => {
        applySections(state, sections, latest.current);
    }, [state, sections, latest]);

    return state.model;
}

export { useFlattenListModel };
