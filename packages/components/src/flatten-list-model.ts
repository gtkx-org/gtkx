import * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { useLatestRef } from "@gtkx/react/internal";
import { useLayoutEffect, useState } from "react";
import type { FlattenListModelOptions, ItemKey } from "./types.js";
import { boundedSplices, type KeyedSplice, keyedSplices } from "./internal/keyed-splice.js";
import { keepingListFocus } from "./internal/list-focus.js";
import { orderSections, placeSection, type SectionPlace } from "./internal/section-end.js";
import {
    applyItems,
    assignValue,
    createListModel,
    type ItemObject,
    ItemObjectClass,
    type ListModelStore,
    notifyValues,
    toPositions,
} from "./list-model.js";

type Section<S, T> = {
    object: ItemObject<S>;
    model: ListModelStore<T>;
    place: SectionPlace;
};

type FlattenState<S, T> = {
    store: Gio.ListStore;
    sections: readonly S[];
    keys: readonly ItemKey[];
    positions: Map<ItemKey, number>;
    entries: Map<ItemKey, Section<S, T>>;
};

type Flatten<S, T> = {
    state: FlattenState<S, T>;
    model: Gtk.FlattenListModel;
};

function createSection<S, T>(key: ItemKey, section: S, options: FlattenListModelOptions<S, T>): Section<S, T> {
    const object = new ItemObjectClass(key, section);
    const model = createListModel(options.getItems(section), options.itemKey);
    model.section = object;

    return { object, model, place: placeSection(model) };
}

function sectionFor<S, T>(
    state: FlattenState<S, T>,
    key: ItemKey,
    section: S,
    options: FlattenListModelOptions<S, T>,
    changed: Set<GObject.Object>,
): Section<S, T> {
    const existing = state.entries.get(key);

    if (existing === undefined) {
        return createSection(key, section, options);
    }

    if (!Object.is(existing.object.value, section)) {
        assignValue(existing.object, section);
        applyItems(existing.model, options.getItems(section), options.itemKey);
        changed.add(existing.object);
    }

    return existing;
}

function applySections<S, T>(
    state: FlattenState<S, T>,
    sections: readonly S[],
    options: FlattenListModelOptions<S, T>,
): void {
    if (sections === state.sections) {
        return;
    }

    const changed: Set<GObject.Object> = new Set();
    const next = sections.map((section, index) =>
        sectionFor(state, options.key(section, index), section, options, changed),
    );
    const keys = next.map(({ object }) => object.key);
    const positions = toPositions(keys);

    const splices = keyedSplices(state.keys, keys, state.positions, positions, false);
    const addedSections = ({ start, added }: KeyedSplice) => next.slice(start, start + added);
    const addedRows = (splice: KeyedSplice) =>
        addedSections(splice).reduce((rows, { model }) => rows + model.current.keys.length, 0);

    keepingListFocus(() => {
        for (const splice of boundedSplices(splices, addedRows, 1)) {
            state.store.splice(
                splice.start,
                splice.removed,
                addedSections(splice).map(({ model }) => model),
            );
        }
    });

    state.sections = sections;
    state.keys = keys;
    state.positions = positions;
    state.entries = new Map(next.map((entry) => [entry.object.key, entry]));
    orderSections(next.map(({ place }) => place));
    notifyValues(changed);
}

function createFlatten<S, T>(sections: readonly S[], options: FlattenListModelOptions<S, T>): Flatten<S, T> {
    const state: FlattenState<S, T> = {
        store: Gio.ListStore.new(Gio.ListModel),
        sections: [],
        keys: [],
        positions: new Map(),
        entries: new Map(),
    };
    applySections(state, sections, options);

    return { state, model: Gtk.FlattenListModel.new(state.store) };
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
 * section renders again. Rows added at the end of a section that another one follows splice the whole section, whose
 * other rows keep their list items, selection and focus, because GTK before 4.25.1 can crash otherwise. A section that
 * moves is spliced with the sections it crosses, as a moved item of {@link useListModel} is, so GTK keeps its rows,
 * their selection and focus. When that splice spans more than 4,096 rows, each of its sections is spliced on its own
 * instead, and the rows of a moved section lose their list items, selection and focus.
 *
 * The model reads the arrays by position after the commit, so pass new arrays for a change rather than mutating them.
 *
 * @param sections The sections, in order.
 * @param options `key` returns the key of a section, `getItems` its items, and `itemKey` the key of an item.
 * @returns The model.
 * @throws In development, when two sections, or two items of a section, have the same key.
 */
function useFlattenListModel<S, T>(
    sections: readonly S[],
    options: FlattenListModelOptions<S, T>,
): Gtk.FlattenListModel {
    const latest = useLatestRef(options);
    const [{ state, model }] = useState(() => createFlatten(sections, options));

    useLayoutEffect(() => {
        applySections(state, sections, latest.current);
    }, [state, sections, latest]);

    return model;
}

export { useFlattenListModel };
