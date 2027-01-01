import type * as GObject from "@gtkx/gi/gobject";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { createLogger, type Logger } from "@gtkx/utils";
import type { ItemKey, ListItem, ListSection } from "../types.js";
import type { ItemView } from "./item-view.js";
import { trackRow } from "../item-factory.js";
import {
    applyItems,
    createListModel,
    type ItemObject,
    hasObject,
    ItemObjectClass,
    type ListModelStore,
    toKeyedRows,
} from "../list-model.js";
import { createTree, hasTreeRow, syncRoots, type Tree } from "../tree-list-model.js";
import {
    type Announcer,
    announcingSplices,
    type Change,
    createAnnouncer,
    IMMEDIATELY,
    type RenewedRow,
} from "./announcer.js";
import { indexKeys, type KeyedRows } from "./keyed-splice.js";
import { isSameList, occurrenceKey, pairKeys } from "./keys.js";
import { keepingListFocus, type RowTracker } from "./list-focus.js";
import { announceWholeSections } from "./section-end.js";
import { findSection, spliceSections } from "./section-store.js";
import { assignValue, notifyValues, sectionFor } from "./shown-rows.js";

type CollectionSource = {
    items: readonly ListItem[] | undefined;
    sections: readonly ListSection[] | undefined;
    isFlat: boolean;
    isApplied: boolean;
};

type Group = {
    section: ItemObject<ListSection> | null;
    root: ListModelStore<ListItem>;
    tree: Tree<ListItem> | null;
    expanded: Set<Gtk.TreeListRow>;
};

type GroupSource = {
    key: ItemKey;
    section: ListSection | null;
    items: readonly ListItem[];
};

type CollectionState = {
    componentName: string;
    warnedIds: Set<string>;
    store: Gio.ListStore;
    model: Gtk.FlattenListModel;
    announcer: Announcer;
    source: CollectionSource;
    isTree: boolean;
    groups: readonly Group[];
    keys: readonly ItemKey[];
    positions: ReadonlyMap<ItemKey, number>;
    version: number;
    listeners: Set<() => void>;
    toggleListeners: Set<() => void>;
    keptIds: readonly string[];
    requestedRows: readonly RequestedRows[];
    isSyncing: boolean;
    isApplying: boolean;
    subscribe: (listener: () => void) => () => void;
    getVersion: () => number;
};

type Collection = {
    state: CollectionState;
    source: CollectionSource;
};

type MatchedRows = {
    positions: number[];
    ids: string[];
};

type RequestedRows = {
    requested: readonly string[];
    rows: MatchedRows;
};

type Match = {
    position: number;
    id: string;
};

type ExpandedRow = {
    row: Gtk.TreeListRow;
    group: Group;
    id: string;
    offset: number;
    position: number;
};

type Level = {
    store: ListModelStore<ListItem>;
    rowAt: ((index: number) => Gtk.TreeListRow | null) | null;
};

type Identified = { id: string };

const NO_ITEMS: readonly ListItem[] = [];
const NO_SECTIONS: readonly ListSection[] = [];
const NO_ROWS: MatchedRows = { positions: [], ids: [] };
const EMPTY_SOURCE: CollectionSource = { items: undefined, sections: undefined, isFlat: false, isApplied: true };
const log: Logger = createLogger("components");
const pairedKeys: WeakMap<readonly Identified[], ItemKey[]> = new WeakMap();
const pairedRows: WeakMap<readonly Identified[], KeyedRows> = new WeakMap();
const states: WeakMap<Gtk.FlattenListModel, CollectionState> = new WeakMap();

const pairIds = (entries: readonly Identified[]): ItemKey[] => pairKeys(entries.map(({ id }) => id));

function keyFor(_entry: Identified, index: number, entries: readonly Identified[]): ItemKey {
    return pairedKeys.getOrInsertComputed(entries, pairIds)[index] as ItemKey;
}

function findIndex(entries: readonly Identified[], key: ItemKey): number | undefined {
    const rows = pairedRows.getOrInsertComputed(entries, () =>
        indexKeys(pairedKeys.getOrInsertComputed(entries, pairIds)),
    );

    return rows.positions.get(key);
}

function findEntry<T extends Identified>(entries: readonly T[], key: ItemKey): T | null {
    const index = findIndex(entries, key);

    return index === undefined ? null : (entries[index] ?? null);
}

const isExpandable = (item: ListItem): boolean =>
    item.isExpandable ?? (item.children !== undefined && item.children.length > 0);

const getChildren = (item: ListItem): readonly ListItem[] | null =>
    isExpandable(item) ? (item.children ?? NO_ITEMS) : null;

const isSameItem = (previous: ListItem, next: ListItem): boolean =>
    Object.is(previous.value, next.value) &&
    previous.shouldHideExpander === next.shouldHideExpander &&
    previous.shouldIndentForDepth === next.shouldIndentForDepth &&
    previous.shouldIndentForIcon === next.shouldIndentForIcon;

const TREE_OPTIONS = { current: { key: keyFor, getChildren } };

function getListItem(object: GObject.Object | null): ListItem | null {
    return object instanceof ItemObjectClass ? (object.value as ListItem) : null;
}

function isTreeSource({ items, sections, isFlat }: CollectionSource): boolean {
    if (isFlat) {
        return false;
    }

    return sections === undefined
        ? (items ?? NO_ITEMS).some(isExpandable)
        : sections.some((section) => section.data.some(isExpandable));
}

function groupSources({ items, sections }: CollectionSource): GroupSource[] {
    if (sections === undefined) {
        return [{ key: "", section: null, items: items ?? NO_ITEMS }];
    }

    return sections.map((section, index) => ({ key: keyFor(section, index, sections), section, items: section.data }));
}

function groupModel(group: Group): GObject.Object {
    return group.tree?.model ?? group.root;
}

function groupSize(group: Group): number {
    return group.tree === null ? group.root.current.keys.length : group.tree.model.getNItems();
}

function createGroup({ key, section, items }: GroupSource, isTree: boolean): Group {
    const object = section === null ? null : new ItemObjectClass(key, section);
    const root = createListModel(items, keyFor);
    root.section = object;

    return arrangeRows({ section: object, root }, isTree);
}

function arrangeRows({ section, root }: Pick<Group, "section" | "root">, isTree: boolean): Group {
    root.shouldSplitMoves = isTree;

    return { section, root, tree: isTree ? createTree(root, TREE_OPTIONS) : null, expanded: new Set() };
}

function renewItems(_model: Gio.ListModel, rows: readonly RenewedRow[]): void {
    const changed = rows.filter(({ object, value }) => !isSameItem(object.value as ListItem, value as ListItem));

    for (const { object, value } of rows) {
        assignValue(object, value);
    }

    notifyValues(new Set(changed.map(({ object }) => object)));
}

function syncItems({ root, tree }: Group, items: readonly ListItem[], change: Change): void {
    const itemChange = { ...change, renew: renewItems };

    if (tree === null) {
        applyItems(root, items, keyFor, itemChange);
    } else {
        syncRoots(tree, items, keyFor, itemChange);
    }
}

function syncGroup(group: Group, { section, items }: GroupSource, change: Change, renamed: Set<GObject.Object>): void {
    if (group.section !== null && section !== null && !Object.is(group.section.value, section)) {
        if (!Object.is(group.section.value.value, section.value)) {
            renamed.add(group.section);
        }

        assignValue(group.section, section);
    }

    if (items !== group.root.current.items) {
        syncItems(group, items, change);
    }
}

function applyGroups(state: CollectionState, sources: GroupSource[], isTree: boolean, isRegrouped: boolean): void {
    const { store, model, groups: sections } = state;
    const previous = { sections, keys: state.keys, positions: state.positions };
    const renamed: Set<GObject.Object> = new Set();
    const isRearranged = isTree !== state.isTree;
    const { keys, positions } = toKeyedRows(sources.map(({ key }) => key));

    const groups = sources.map((source) => {
        const group = isRegrouped ? undefined : findSection(previous, source.key);

        if (group === undefined) {
            return createGroup(source, isTree);
        }

        return isRearranged ? arrangeRows(group, isTree) : group;
    });

    const sync = (index: number, change: Change) => {
        syncGroup(groups[index] as Group, sources[index] as GroupSource, change, renamed);
    };

    announcingSplices(state.announcer, (change) => {
        if (isRegrouped || isRearranged) {
            change.announce({ start: 0, removed: model.getNItems(), added: 0 }, () => {
                store.removeAll();

                for (const index of groups.keys()) {
                    sync(index, IMMEDIATELY);
                }

                store.splice(0, 0, groups.map(groupModel));
            });
        } else {
            spliceSections(previous, { sections: groups, keys, positions }, change, {
                store,
                getModel: groupModel,
                getObject: ({ section }) => section,
                getSize: groupSize,
                sync,
                empty: (group, changeRows) => {
                    syncItems(group, NO_ITEMS, changeRows);
                },
                renew: (index) => {
                    const group = createGroup(sources[index] as GroupSource, isTree);
                    groups[index] = group;

                    return group;
                },
            });
        }
    });

    state.groups = groups;
    state.keys = keys;
    state.positions = positions;
    notifyValues(renamed);
}

function hasRow({ store }: CollectionState, item: GObject.Object): boolean {
    for (let index = 0; index < store.getNItems(); index++) {
        const model = store.getItem(index);

        if (model instanceof Gtk.TreeListModel ? hasTreeRow(model, item) : hasObject(model, item)) {
            return true;
        }
    }

    return false;
}

function trackTreeRow(state: CollectionState, row: Gtk.Widget): RowTracker | undefined {
    return trackRow(row, {
        hasItem: (item) => hasRow(state, item),
        findPosition: (object) => {
            const item = getListItem(object);

            return item === null ? -1 : positionFor(state, item.id);
        },
    });
}

function syncCollection(state: CollectionState, source: CollectionSource): void {
    const previous = state.source;
    const isTree = isTreeSource(source);
    const sources = groupSources(source);
    const isRegrouped = (source.sections === undefined) !== (previous.sections === undefined);

    keepingListFocus(
        () => {
            state.isSyncing = true;

            try {
                applyGroups(state, sources, isTree, isRegrouped);
            } finally {
                state.isSyncing = false;
            }

            state.source = source;
            source.isApplied = true;
            state.isTree = isTree;
            state.version += 1;

            for (const listener of state.listeners) {
                listener();
            }
        },
        {
            trackRow: (row) => (isTree || state.isTree ? trackTreeRow(state, row) : undefined),
            restoreRows: () => {
                applyExpansion(state, state.keptIds);
            },
        },
    );

    warnRepeatedIds(state);
}

function createCollectionState(componentName: string): CollectionState {
    const store = Gio.ListStore.new(Gio.ListModel);
    const model = Gtk.FlattenListModel.new(store);
    const announcer = createAnnouncer(model);
    announceWholeSections(model);

    const state: CollectionState = {
        componentName,
        warnedIds: new Set(),
        store,
        model,
        announcer,
        source: EMPTY_SOURCE,
        isTree: false,
        groups: [],
        keys: [],
        positions: new Map(),
        version: 0,
        listeners: new Set(),
        toggleListeners: new Set(),
        keptIds: [],
        requestedRows: [],
        isSyncing: false,
        isApplying: false,
        subscribe: (listener) => {
            state.listeners.add(listener);

            return () => {
                state.listeners.delete(listener);
            };
        },
        getVersion: () => state.version,
    };

    states.set(state.model, state);

    model.connect("items-changed", () => {
        state.requestedRows = [];
    });

    return state;
}

function getViewState(view: ItemView, caller: string): CollectionState {
    const selection = view.getModel();

    const model =
        selection instanceof Gtk.SingleSelection ||
        selection instanceof Gtk.MultiSelection ||
        selection instanceof Gtk.NoSelection
            ? selection.getModel()
            : null;

    const state = model instanceof Gtk.FlattenListModel ? states.get(model) : undefined;

    if (state === undefined) {
        throw new Error(`${caller} takes a view that ListView, GridView or ColumnView renders.`);
    }

    return state;
}

function isIdle(state: CollectionState): boolean {
    return !state.isApplying && !state.isSyncing;
}

function* indexesFor(store: ListModelStore<ListItem>, id: string): Generator<number> {
    for (let occurrence = 0; ; occurrence++) {
        const index = store.current.positions.get(occurrenceKey(id, occurrence));

        if (index === undefined) {
            return;
        }

        yield index;
    }
}

function matchIndexes(store: ListModelStore<ListItem>, wanted: ReadonlySet<string>): number[] {
    const { items } = store.current;

    if (wanted.size < items.length) {
        return [...wanted].flatMap((id) => [...indexesFor(store, id)]).sort((a, b) => a - b);
    }

    return items
        .keys()
        .filter((index) => wanted.has((items[index] as ListItem).id))
        .toArray();
}

function childStore(group: Group, row: Gtk.TreeListRow): ListModelStore<ListItem> | null {
    const object = row.getItem();

    return object === null ? null : (group.tree?.state.children.get(object) ?? null);
}

function expandedRows(state: CollectionState): ExpandedRow[] {
    const rows: ExpandedRow[] = [];
    let offset = 0;

    for (const group of state.groups) {
        for (const row of group.expanded) {
            const item = row.getExpanded() ? getListItem(row.getItem()) : null;

            if (item === null) {
                group.expanded.delete(row);
            } else {
                rows.push({ row, group, id: item.id, offset, position: offset + row.getPosition() });
            }
        }

        offset += groupSize(group);
    }

    return rows.sort((a, b) => a.position - b.position);
}

function expandedIds(state: CollectionState): string[] {
    return expandedRows(state).map(({ id }) => id);
}

function rootLevel({ root, tree }: Group): Level {
    return { store: root, rowAt: tree === null ? null : (index) => tree.model.getChildRow(index) };
}

function childLevel(store: ListModelStore<ListItem>, row: Gtk.TreeListRow): Level {
    return { store, rowAt: (index) => row.getChildRow(index) };
}

function matchLevel({ store, rowAt }: Level, offset: number, wanted: ReadonlySet<string>, matches: Match[]): void {
    for (const index of matchIndexes(store, wanted)) {
        const position = rowAt === null ? index : rowAt(index)?.getPosition();

        if (position !== undefined) {
            matches.push({ position: offset + position, id: (store.current.items[index] as ListItem).id });
        }
    }
}

function findRows(state: CollectionState, ids: Iterable<string>): MatchedRows {
    const wanted = new Set(ids);

    if (wanted.size === 0) {
        return NO_ROWS;
    }

    const matches: Match[] = [];
    let offset = 0;

    for (const group of state.groups) {
        matchLevel(rootLevel(group), offset, wanted, matches);
        offset += groupSize(group);
    }

    for (const expanded of expandedRows(state)) {
        const store = childStore(expanded.group, expanded.row);

        if (store !== null) {
            matchLevel(childLevel(store, expanded.row), expanded.offset, wanted, matches);
        }
    }

    matches.sort((a, b) => a.position - b.position);

    return { positions: matches.map(({ position }) => position), ids: matches.map(({ id }) => id) };
}

function keepRows(state: CollectionState, ids: readonly string[], rows: MatchedRows): void {
    state.requestedRows = [{ requested: ids, rows }, ...state.requestedRows.slice(0, 1)];
}

function rowsFor(state: CollectionState, ids: readonly string[]): MatchedRows {
    const known = state.requestedRows.find(({ requested }) => isSameList(requested, ids));
    const rows = known?.rows ?? findRows(state, ids);

    if (known === undefined) {
        keepRows(state, ids, rows);
    }

    return rows;
}

function rowsAt(state: CollectionState, positions: number[]): MatchedRows {
    const rows = { positions, ids: idsAt(state, positions) };
    keepRows(state, rows.ids, rows);

    return rows;
}

function warnRepeatedIds(state: CollectionState): void {
    if (process.env.NODE_ENV === "production") {
        return;
    }

    const { componentName, groups, warnedIds } = state;
    const seen: Set<string> = new Set();

    const items = [
        ...groups.flatMap(({ root }) => root.current.items),
        ...expandedRows(state).flatMap(({ group, row }) => childStore(group, row)?.current.items ?? NO_ITEMS),
    ];

    for (const { id } of items) {
        if (seen.has(id) && !warnedIds.has(id)) {
            warnedIds.add(id);

            log.warn(
                `${componentName} was given two items with the id ${JSON.stringify(id)}. Selection and expansion look ` +
                    "for an id in every section and tree branch, so they can pick the wrong item. Give each item an " +
                    "id of its own.",
            );
        }

        seen.add(id);
    }
}

function positionFor(state: CollectionState, id: string): number {
    return findRows(state, [id]).positions[0] ?? -1;
}

function groupItemAt({ root, tree }: Group, index: number): ListItem | null {
    return tree === null
        ? (root.current.items[index] ?? null)
        : getListItem(tree.model.getRow(index)?.getItem() ?? null);
}

function idsAt(state: CollectionState, positions: readonly number[]): string[] {
    const ids: string[] = [];
    let offset = 0;
    let next = 0;

    for (const group of state.groups) {
        const end = offset + groupSize(group);

        for (let position = positions[next]; position !== undefined && position < end; position = positions[next]) {
            const item = groupItemAt(group, position - offset);
            next += 1;

            if (item !== null) {
                ids.push(item.id);
            }
        }

        if (next === positions.length) {
            break;
        }

        offset = end;
    }

    return ids;
}

function idAt(state: CollectionState, position: number): string | null {
    return position < 0 ? null : (idsAt(state, [position])[0] ?? null);
}

function indexInGroups(state: CollectionState, object: ItemObject): number | null {
    let offset = 0;

    for (const group of state.groups) {
        const index = group.root.current.positions.get(object.key);

        if (index !== undefined && group.root.objects.get(object.key) === object) {
            return offset + index;
        }

        offset += groupSize(group);
    }

    return null;
}

function indexInSource(source: CollectionSource, object: ItemObject): number | null {
    const sectionKey = sectionFor(object)?.key ?? "";
    let offset = 0;

    for (const { key, items } of groupSources(source)) {
        if (key === sectionKey) {
            const index = findIndex(items, object.key);

            return index === undefined ? null : offset + index;
        }

        offset += items.length;
    }

    return null;
}

function indexFor({ state, source }: Collection, object: ItemObject, position: number): number {
    if (state.isTree) {
        return position;
    }

    return (source.isApplied ? indexInGroups(state, object) : indexInSource(source, object)) ?? position;
}

function findSectionItems({ items, sections }: CollectionSource, section: ItemObject | null): readonly ListItem[] {
    if (section === null) {
        return sections === undefined ? (items ?? NO_ITEMS) : NO_ITEMS;
    }

    return findEntry(sections ?? NO_SECTIONS, section.key)?.data ?? NO_ITEMS;
}

function findItem(source: CollectionSource, object: GObject.Object, row: Gtk.TreeListRow | null): ListItem | null {
    if (!(object instanceof ItemObjectClass)) {
        return null;
    }

    const parent = row?.getParent() ?? null;
    const parentObject = parent?.getItem() ?? null;

    if (parentObject === null) {
        return findEntry(findSectionItems(source, sectionFor(object)), object.key);
    }

    const parentItem = findItem(source, parentObject, parent);

    return parentItem === null ? null : findEntry(getChildren(parentItem) ?? NO_ITEMS, object.key);
}

const findListSection = ({ sections }: CollectionSource, { key }: ItemObject): ListSection | null =>
    findEntry(sections ?? NO_SECTIONS, key);

function expandRow(row: Gtk.TreeListRow, children: ListModelStore<ListItem>, { announce }: Change): void {
    if (!row.getExpanded()) {
        announce({ start: row.getPosition() + 1, removed: 0, added: children.current.keys.length }, () => {
            row.setExpanded(true);
        });
    }
}

function collapseRow(
    row: Gtk.TreeListRow,
    position: number,
    children: ListModelStore<ListItem> | null,
    change: Change,
): void {
    const object = row.getItem();

    const collapse = (): void => {
        row.setExpanded(false);
    };

    if (object !== null && change.isShown(object)) {
        change.later(collapse);
    } else {
        change.announce({ start: position + 1, removed: children?.current.keys.length ?? 0, added: 0 }, collapse);
    }
}

function expandWanted(group: Group, wanted: ReadonlySet<string>, change: Change): void {
    const levels: Level[] = [rootLevel(group)];

    for (let level = levels.pop(); level !== undefined; level = levels.pop()) {
        const { store, rowAt } = level;

        for (const index of matchIndexes(store, wanted)) {
            const row = rowAt?.(index) ?? null;
            const children = row?.isExpandable() === true ? childStore(group, row) : null;

            if (row === null || children === null) {
                continue;
            }

            expandRow(row, children, change);
            group.expanded.add(row);
            levels.push(childLevel(children, row));
        }
    }
}

function applyExpansion(state: CollectionState, ids: readonly string[]): void {
    const wanted = new Set(ids);
    state.keptIds = ids;
    state.isApplying = true;

    try {
        announcingSplices(state.announcer, (change) => {
            for (const { row, group, id, position } of expandedRows(state).toReversed()) {
                if (!wanted.has(id)) {
                    collapseRow(row, position, childStore(group, row), change);
                    group.expanded.delete(row);
                }
            }

            let offset = 0;

            for (const group of state.groups) {
                if (group.tree !== null) {
                    expandWanted(group, wanted, {
                        ...change,
                        announce: (rows, splice) => {
                            change.announce({ ...rows, start: offset + rows.start }, splice);
                        },
                    });
                }

                offset += groupSize(group);
            }
        });
    } finally {
        state.isApplying = false;
    }

    warnRepeatedIds(state);
}

function groupOfRow(state: CollectionState, row: Gtk.TreeListRow): Group | undefined {
    let top = row;

    for (let parent = row.getParent(); parent !== null; parent = parent.getParent()) {
        top = parent;
    }

    const object = top.getItem();

    return state.groups.find(
        ({ root }) => object instanceof ItemObjectClass && root.objects.get(object.key) === object,
    );
}

function toggleRow(state: CollectionState, row: Gtk.TreeListRow): void {
    const item = row.isExpandable() ? getListItem(row.getItem()) : null;

    if (!isIdle(state) || item === null) {
        return;
    }

    const expanded = groupOfRow(state, row)?.expanded;
    const kept = new Set(state.keptIds);

    if (row.getExpanded()) {
        expanded?.add(row);
        kept.add(item.id);
    } else {
        expanded?.delete(row);
        kept.delete(item.id);
    }

    state.keptIds = [...kept];
    warnRepeatedIds(state);

    for (const listener of state.toggleListeners) {
        listener();
    }
}

function watchToggles(state: CollectionState, listener: () => void): () => void {
    state.toggleListeners.add(listener);

    return () => {
        state.toggleListeners.delete(listener);
    };
}

export {
    applyExpansion,
    createCollectionState,
    expandedIds,
    findItem,
    findListSection,
    getViewState,
    idAt,
    idsAt,
    indexFor,
    isIdle,
    isSameItem,
    positionFor,
    rowsAt,
    rowsFor,
    syncCollection,
    toggleRow,
    watchToggles,
    type Collection,
    type CollectionState,
    type MatchedRows,
};
