import * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { createLogger, type Logger } from "@gtkx/utils";
import type { ItemKey, ListItem, ListSection } from "../types.js";
import {
    applyItems,
    assignValue,
    createListModel,
    type ItemObject,
    ItemObjectClass,
    type ListModelStore,
    notifyValues,
    toPositions,
} from "../list-model.js";
import { createTree, syncChildren, type Tree } from "../tree-list-model.js";
import { type Announce, type Announcer, announcingSplices, createAnnouncer, spliceNow } from "./announcer.js";
import type { ItemView } from "./item-view.js";
import { joinParts } from "./keys.js";
import { keepingListFocus } from "./list-focus.js";
import { announceWholeSections } from "./section-end.js";
import { findSection, spliceSections } from "./section-store.js";

type CollectionSource = {
    items: readonly ListItem[] | undefined;
    sections: readonly ListSection[] | undefined;
    isFlat: boolean;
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
    /** The name of the component, for the development warning. */
    componentName: string;
    /** The repeated ids the development warning has named. */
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
    /** The ids last applied to the expansion, plus or minus the rows toggled since, whether their rows show or not. */
    keptIds: readonly string[];
    isSyncing: boolean;
    isApplying: boolean;
    subscribe: (listener: () => void) => () => void;
    getVersion: () => number;
};

/** The state of a component's collection, and the data the component rendered with it. */
type Collection = {
    state: CollectionState;
    source: CollectionSource;
};

type MatchedRows = {
    positions: number[];
    ids: string[];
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
    rowAt: (index: number) => Gtk.TreeListRow | null;
};

type Identified = { id: string };

const NO_ITEMS: readonly ListItem[] = [];
const NO_ROWS: MatchedRows = { positions: [], ids: [] };
const EMPTY_SOURCE: CollectionSource = { items: undefined, sections: undefined, isFlat: false };
const log: Logger = createLogger("components");
const pairedKeys: WeakMap<readonly Identified[], ItemKey[]> = new WeakMap();
const states: WeakMap<Gtk.FlattenListModel, CollectionState> = new WeakMap();

const occurrenceKey = (id: string, occurrence: number): ItemKey =>
    occurrence === 0 ? id : joinParts([id, String(occurrence)]);

function pairKeys(entries: readonly Identified[]): ItemKey[] {
    const counts: Map<string, number> = new Map();

    return entries.map(({ id }) => {
        const occurrence = counts.get(id) ?? 0;
        counts.set(id, occurrence + 1);

        return occurrenceKey(id, occurrence);
    });
}

/** The key of an item or section: its id, paired with its occurrence when the id repeats among its siblings. */
function keyFor(_entry: Identified, index: number, entries: readonly Identified[]): ItemKey {
    return pairedKeys.getOrInsertComputed(entries, pairKeys)[index] as ItemKey;
}

const isExpandable = (item: ListItem): boolean =>
    item.isExpandable ?? (item.children !== undefined && item.children.length > 0);

const getChildren = (item: ListItem): readonly ListItem[] | null =>
    isExpandable(item) ? (item.children ?? NO_ITEMS) : null;

/**
 * Whether an item renders the same as the item it replaces under its id: new `{ id, value }` wrappers around the same
 * value change nothing.
 */
const isSameItem = (previous: ListItem, next: ListItem): boolean =>
    Object.is(previous.value, next.value) &&
    previous.shouldHideExpander === next.shouldHideExpander &&
    previous.shouldIndentForDepth === next.shouldIndentForDepth &&
    previous.shouldIndentForIcon === next.shouldIndentForIcon;

const TREE_OPTIONS = { current: { key: keyFor, getChildren, isSameValue: isSameItem } };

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
    root.isSameValue = isSameItem;

    return arrangeRows({ section: object, root }, isTree);
}

/** Shows the items of a group as a flat list or as a tree, whose rows hold the same item objects. */
function arrangeRows({ section, root }: Pick<Group, "section" | "root">, isTree: boolean): Group {
    root.shouldSplitMoves = isTree;

    return { section, root, tree: isTree ? createTree(root, TREE_OPTIONS) : null, expanded: new Set() };
}

/** Splices the latest items into a group. */
function syncGroup(
    group: Group,
    { section, items }: GroupSource,
    announce: Announce,
    renamed: Set<GObject.Object>,
): void {
    const { root, tree } = group;

    if (group.section !== null && section !== null && !Object.is(group.section.value, section)) {
        if (!Object.is(group.section.value.value, section.value)) {
            renamed.add(group.section);
        }

        assignValue(group.section, section);
    }

    if (items === root.current.items) {
        return;
    }

    applyItems(root, items, keyFor, announce);

    if (tree !== null) {
        syncChildren(tree.state, root, (index) => tree.model.getChildRow(index), announce);
    }
}

function applyGroups(state: CollectionState, sources: GroupSource[], isTree: boolean, isRegrouped: boolean): void {
    const { store, model, groups: sections } = state;
    const previous = { sections, keys: state.keys, positions: state.positions };
    const renamed: Set<GObject.Object> = new Set();
    const isRearranged = isTree !== state.isTree;
    const keys = sources.map(({ key }) => key);
    const positions = toPositions(keys);
    const groups = sources.map((source) => {
        const group = isRegrouped ? undefined : findSection(previous, source.key);

        if (group === undefined) {
            return createGroup(source, isTree);
        }

        return isRearranged ? arrangeRows(group, isTree) : group;
    });
    const sync = (index: number, announce: Announce) => {
        syncGroup(groups[index] as Group, sources[index] as GroupSource, announce, renamed);
    };

    announcingSplices(state.announcer, (announce) => {
        if (isRegrouped || isRearranged) {
            announce({ start: 0, removed: model.getNItems(), added: 0 }, () => {
                store.removeAll();

                for (const index of groups.keys()) {
                    sync(index, spliceNow);
                }

                store.splice(0, 0, groups.map(groupModel));
            });
        } else {
            spliceSections(store, previous, { sections: groups, keys, positions }, announce, {
                getModel: groupModel,
                getSize: groupSize,
                sync,
            });
        }
    });

    state.groups = groups;
    state.keys = keys;
    state.positions = positions;
    notifyValues(renamed);
}

/**
 * Gives the collection new data, splicing each group by key. A change between items and sections replaces every group.
 * A change between a flat list and a tree replaces every row, whose item keeps its object, and with it the cells that
 * the listeners hand over to the new rows. Selection and expansion changes GTK makes meanwhile are not reported. GTK
 * creates a row that moves anew and collapsed, so the rows expand again when the focus was inside one.
 */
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
            state.isTree = isTree;
            state.version += 1;

            for (const listener of state.listeners) {
                listener();
            }
        },
        () => {
            applyExpansion(state, state.keptIds);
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

    return state;
}

/**
 * Returns the collection that a component shows in the view.
 *
 * @param caller The public function that takes the view, for the error.
 */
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
        const index = store.positions.get(occurrenceKey(id, occurrence));

        if (index === undefined) {
            return;
        }

        yield index;
    }
}

function childStore(group: Group, row: Gtk.TreeListRow): ListModelStore<ListItem> | null {
    const object = row.getItem();

    return object === null ? null : (group.tree?.state.children.get(object) ?? null);
}

/** The rows of the tree that are expanded, in visible order. Rows GTK collapsed or removed are forgotten. */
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

function matchChildren(
    { row, offset }: ExpandedRow,
    store: ListModelStore<ListItem>,
    wanted: ReadonlySet<string>,
    matches: Match[],
): void {
    for (const id of wanted) {
        for (const index of indexesFor(store, id)) {
            const child = row.getChildRow(index);

            if (child !== null) {
                matches.push({ position: offset + child.getPosition(), id });
            }
        }
    }
}

/**
 * The positions of the rows that show `ids`, in visible order. A tree row counts only while the rows it is nested in are
 * expanded.
 */
function rowsFor(state: CollectionState, ids: Iterable<string>): MatchedRows {
    const wanted = new Set(ids);

    if (wanted.size === 0) {
        return NO_ROWS;
    }

    const matches: Match[] = [];
    let offset = 0;

    for (const group of state.groups) {
        const { root, tree } = group;

        for (const id of wanted) {
            for (const index of indexesFor(root, id)) {
                const position = tree === null ? index : tree.model.getChildRow(index)?.getPosition();

                if (position !== undefined) {
                    matches.push({ position: offset + position, id });
                }
            }
        }

        offset += groupSize(group);
    }

    for (const expanded of expandedRows(state)) {
        const store = childStore(expanded.group, expanded.row);

        if (store !== null) {
            matchChildren(expanded, store, wanted, matches);
        }
    }

    matches.sort((a, b) => a.position - b.position);

    return { positions: matches.map(({ position }) => position), ids: matches.map(({ id }) => id) };
}

/**
 * Warns in development about each id that several items share among those {@link rowsFor} looks through: the items of
 * every section, and the children of every expanded row.
 */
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
    return rowsFor(state, [id]).positions[0] ?? -1;
}

function groupItemAt({ root, tree }: Group, index: number): ListItem | null {
    return tree === null
        ? (root.current.items[index] ?? null)
        : getListItem(tree.model.getRow(index)?.getItem() ?? null);
}

function itemAt(state: CollectionState, position: number): ListItem | null {
    let offset = 0;

    for (const group of state.groups) {
        const size = groupSize(group);
        const index = position - offset;

        if (index < size) {
            return groupItemAt(group, index);
        }

        offset += size;
    }

    return null;
}

function idAt(state: CollectionState, position: number): string | null {
    return position < 0 ? null : (itemAt(state, position)?.id ?? null);
}

function idsAt(state: CollectionState, positions: number[]): string[] {
    return positions.flatMap((position) => itemAt(state, position)?.id ?? []);
}

/** The ids of as many items as `count`, from the one at the position on. */
function idsFrom(state: CollectionState, position: number, count: number): string[] {
    const ids: string[] = [];
    const end = position + count;
    let offset = 0;

    for (const group of state.groups) {
        const size = groupSize(group);

        for (let index = Math.max(position - offset, 0); index < Math.min(size, end - offset); index++) {
            const item = groupItemAt(group, index);

            if (item !== null) {
                ids.push(item.id);
            }
        }

        offset += size;

        if (offset >= end) {
            break;
        }
    }

    return ids;
}

/**
 * The position of a bound item in the collection. A cell's own position is the item's in every view but a drop-down
 * popup that filters its rows, which is never a tree.
 */
function indexOf(state: CollectionState, object: ItemObject, position: number): number {
    if (state.isTree) {
        return position;
    }

    let offset = 0;

    for (const group of state.groups) {
        const index = group.root.positions.get(object.key);

        if (index !== undefined && group.root.objects.get(object.key) === object) {
            return offset + index;
        }

        offset += groupSize(group);
    }

    return position;
}

/** Expands the rows of a group that show the wanted ids, each level from its first row to its last. */
function expandWanted(
    group: Group,
    tree: Tree<ListItem>,
    wanted: ReadonlySet<string>,
    offset: number,
    announce: Announce,
): void {
    const levels: Level[] = [{ store: group.root, rowAt: (index) => tree.model.getChildRow(index) }];

    for (let level = levels.pop(); level !== undefined; level = levels.pop()) {
        const { store, rowAt } = level;
        const indexes = [...wanted].flatMap((id) => [...indexesFor(store, id)]);

        for (const index of indexes.toSorted((a, b) => a - b)) {
            const row = rowAt(index);
            const children = row?.isExpandable() === true ? childStore(group, row) : null;

            if (row === null || children === null) {
                continue;
            }

            if (!row.getExpanded()) {
                const start = offset + row.getPosition() + 1;
                announce({ start, removed: 0, added: children.current.keys.length }, () => {
                    row.setExpanded(true);
                });
            }

            group.expanded.add(row);
            levels.push({ store: children, rowAt: (child) => row.getChildRow(child) });
        }
    }
}

/**
 * Expands the tree rows that show `ids` and collapses the others. A row expands only while its parent is expanded, and
 * rows collapse from the last one up. Rows close to each other are announced as one change, as spliced rows are.
 */
function applyExpansion(state: CollectionState, ids: readonly string[]): void {
    const wanted = new Set(ids);
    state.keptIds = ids;
    state.isApplying = true;

    try {
        announcingSplices(state.announcer, (announce) => {
            for (const { row, group, id, position } of expandedRows(state).toReversed()) {
                if (!wanted.has(id)) {
                    const removed = childStore(group, row)?.current.keys.length ?? 0;
                    announce({ start: position + 1, removed, added: 0 }, () => {
                        row.setExpanded(false);
                    });
                    group.expanded.delete(row);
                }
            }

            let offset = 0;

            for (const group of state.groups) {
                if (group.tree !== null) {
                    expandWanted(group, group.tree, wanted, offset, announce);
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

/**
 * Records a row the user or the app expanded or collapsed, and tells the toggle listeners. GTK also notifies the
 * expansion of the rows that a collapse removes, which can no longer expand.
 */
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
    getViewState,
    idAt,
    idsAt,
    idsFrom,
    indexOf,
    isIdle,
    positionFor,
    rowsFor,
    syncCollection,
    toggleRow,
    watchToggles,
    type Collection,
    type CollectionState,
    type MatchedRows,
};
