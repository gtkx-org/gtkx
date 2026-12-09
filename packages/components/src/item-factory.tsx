import type * as GObject from "@gtkx/gi/gobject";
import type { SignalHandlerId } from "@gtkx/runtime";
import * as Gtk from "@gtkx/gi/gtk";
import { createPortal } from "@gtkx/react";
import { createLogger, type Logger } from "@gtkx/utils";
import {
    memo,
    type ReactNode,
    Suspense,
    useLayoutEffect,
    useMemo,
    useReducer,
    useState,
    useSyncExternalStore,
} from "react";
import type { ItemFactoryOptions, ItemFactoryRenderArgs } from "./types.js";
import { ItemObjectClass, subscribeItemValues } from "./list-model.js";

type BoundItem = {
    object: GObject.Object;
    row: Gtk.TreeListRow | null;
};

type CellRecord = {
    key: string;
    listItem: Gtk.ListItem;
    bound: BoundItem | null;
    keyedObject: GObject.Object | null;
    itemKey: string;
    version: number;
    positionHandler: SignalHandlerId | null;
};

type CellHandlers = {
    onSetup: (object: GObject.Object) => void;
    onBind: (object: GObject.Object) => void;
    onUnbind: (object: GObject.Object) => void;
    onTeardown: (object: GObject.Object) => void;
};

type CellStore = {
    handlers: CellHandlers;
    records: Map<Gtk.ListItem, CellRecord>;
    snapshot: CellRecord[] | null;
    listeners: Set<() => void>;
    outlets: number;
    serial: number;
    hasCheckedOutlet: boolean;
    prepare: ((listItem: Gtk.ListItem) => void) | undefined;
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => CellRecord[];
};

type CellRender = (record: CellRecord, bound: BoundItem) => ReactNode;

type ItemCellsProps = {
    store: CellStore;
    render: CellRender;
    shouldRecycle: boolean;
};

type CellProps = Omit<ItemCellsProps, "store"> & {
    record: CellRecord;
    version: number;
};

type ItemFactory = {
    store: CellStore;
    factory: Gtk.SignalListItemFactory;
};

const Cell = memo(CellImpl);
const log: Logger = createLogger("components");

const nextVersion = (version: number): number => version + 1;

function changed(store: CellStore): void {
    store.snapshot = null;

    for (const listener of store.listeners) {
        listener();
    }
}

function touch(store: CellStore, record: CellRecord): void {
    record.version += 1;
    changed(store);
}

function checkOutlet(store: CellStore): void {
    if (process.env.NODE_ENV === "production" || store.hasCheckedOutlet) {
        return;
    }

    store.hasCheckedOutlet = true;
    queueMicrotask(() => {
        if (store.outlets === 0) {
            log.warn(
                "useItemFactory set up a list cell, but the cells element it returned is not rendered, so the cell " +
                    "stays empty. Return that element from the component that calls useItemFactory.",
            );
        }
    });
}

function setupCell(store: CellStore, listItem: Gtk.ListItem): void {
    store.prepare?.(listItem);
    store.serial += 1;
    store.records.set(listItem, {
        key: `gtkx-cell-${String(store.serial)}`,
        listItem,
        bound: null,
        keyedObject: null,
        itemKey: "",
        version: 0,
        positionHandler: null,
    });
    checkOutlet(store);
    changed(store);
}

function bindCell(store: CellStore, record: CellRecord): void {
    const item = record.listItem.getItem();

    if (item === null) {
        return;
    }

    const row = item instanceof Gtk.TreeListRow ? item : null;
    const object = row?.getItem() ?? item;

    if (object !== record.keyedObject) {
        store.serial += 1;
        record.keyedObject = object;
        record.itemKey = String(store.serial);
    }

    record.bound = { object, row };
    store.prepare?.(record.listItem);
    touch(store, record);
}

function unbindCell(store: CellStore, record: CellRecord): void {
    record.bound = null;
    touch(store, record);
}

function teardownCell(store: CellStore, record: CellRecord): void {
    store.records.delete(record.listItem);

    if (record.positionHandler !== null) {
        record.listItem.disconnect(record.positionHandler);
    }

    changed(store);
}

function withRecord(
    store: CellStore,
    object: GObject.Object,
    run: (store: CellStore, record: CellRecord) => void,
): void {
    const record = object instanceof Gtk.ListItem ? store.records.get(object) : undefined;

    if (record !== undefined) {
        run(store, record);
    }
}

function refreshValues(store: CellStore, objects: ReadonlySet<GObject.Object>): void {
    let isChanged = false;

    for (const record of store.records.values()) {
        if (record.bound !== null && objects.has(record.bound.object)) {
            record.version += 1;
            isChanged = true;
        }
    }

    if (isChanged) {
        changed(store);
    }
}

function openOutlet(store: CellStore): () => void {
    store.outlets += 1;
    const unsubscribe = subscribeItemValues((objects) => {
        refreshValues(store, objects);
    });

    return () => {
        store.outlets -= 1;
        unsubscribe();
    };
}

/** Subscribes the cell to its list item's position, so that a cell whose render reads the position follows it. */
function trackPosition(store: CellStore, record: CellRecord): void {
    record.positionHandler ??= record.listItem.connect("notify::position", () => {
        touch(store, record);
    });
}

function createCellStore(prepare?: (listItem: Gtk.ListItem) => void): CellStore {
    const store: CellStore = {
        handlers: {
            onSetup: (object) => {
                if (object instanceof Gtk.ListItem) {
                    setupCell(store, object);
                }
            },
            onBind: (object) => {
                withRecord(store, object, bindCell);
            },
            onUnbind: (object) => {
                withRecord(store, object, unbindCell);
            },
            onTeardown: (object) => {
                withRecord(store, object, teardownCell);
            },
        },
        records: new Map(),
        snapshot: null,
        listeners: new Set(),
        outlets: 0,
        serial: 0,
        hasCheckedOutlet: false,
        prepare,
        subscribe: (listener) => {
            store.listeners.add(listener);

            return () => {
                store.listeners.delete(listener);
            };
        },
        getSnapshot: () => {
            store.snapshot ??= store.records.values().toArray();

            return store.snapshot;
        },
    };

    return store;
}

/**
 * Reads the store's cells. GTK can set cells up while React commits the component that renders them, before the store
 * subscription React makes after the commit, so a layout effect renders the cells again before GTK paints.
 */
function useCellRecords(store: CellStore): CellRecord[] {
    const records = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const [, renderAgain] = useReducer(nextVersion, 0);

    useLayoutEffect(() => {
        if (store.getSnapshot() !== records) {
            renderAgain();
        }
    });

    useLayoutEffect(() => openOutlet(store), [store]);

    return records;
}

/**
 * Portals a cell's content into its list item, inside a `Suspense` boundary of its own. GTK tears down the cells of a
 * list view it hides, so content that suspended to a boundary above the list would be set up and suspend again each
 * time that boundary revealed the list.
 */
function CellImpl({ record, render, shouldRecycle }: CellProps): ReactNode {
    const content = record.bound === null ? null : render(record, record.bound);

    return createPortal(
        <Suspense key={shouldRecycle ? undefined : record.itemKey}>{content}</Suspense>,
        record.listItem,
        record.key,
    );
}

function ItemCells({ store, render, shouldRecycle }: ItemCellsProps): ReactNode {
    return useCellRecords(store).map((record) => (
        <Cell key={record.key} record={record} version={record.version} render={render} shouldRecycle={shouldRecycle} />
    ));
}

function createItemFactory(): ItemFactory {
    const store = createCellStore();
    const factory = new Gtk.SignalListItemFactory();
    factory.connect("setup", store.handlers.onSetup);
    factory.connect("bind", store.handlers.onBind);
    factory.connect("unbind", store.handlers.onUnbind);
    factory.connect("teardown", store.handlers.onTeardown);

    return { store, factory };
}

function itemArgs<T>(store: CellStore, record: CellRecord, { object, row }: BoundItem): ItemFactoryRenderArgs<T> {
    const { listItem } = record;

    return {
        item: (object instanceof ItemObjectClass ? object.value : object) as T,
        listItem,
        row,
        get position() {
            trackPosition(store, record);

            return listItem.getPosition();
        },
    };
}

/**
 * Returns a `Gtk.SignalListItemFactory` whose cells React renders, and the element that renders them. Pass the factory
 * as a list view's, grid view's or column view column's `factory`, or to any other factory setter, and return `cells`
 * anywhere in the component's output: it holds only portals, so its place decides the context the cells see, not where
 * they appear. While a factory sets up cells and its `cells` element is not rendered, GTKX logs a warning in
 * development.
 *
 * The factory works with any model: a model from {@link useListModel}, `Gtk.StringList`, `Gtk.DirectoryList`, a
 * filter or sort model, or a `Gtk.TreeListModel`. It never changes. `cells` changes when `render` or an option
 * changes, and then every cell renders again, so keep `render` stable with the React Compiler or `useCallback`.
 *
 * GTK keeps a list item for each visible row and binds it to another item as the list scrolls or changes. By default a
 * cell's content is keyed by its item, so its state stays with the item and a list item bound to another item mounts
 * new content. With `shouldRecycle`, the content and its state stay with the list item, and a rebind renders it again
 * in place; state that belongs to the item must then live outside the cell. A cell renders again when its list item
 * is bound to another item, when its `ItemObject` gets a new value, and, if its render read `position`, when its row
 * moves.
 *
 * `render` is called inside a cell component GTKX owns, so it must not call hooks: put them in a component that
 * `render` returns. Each cell has its own `Suspense` boundary, and an error in a cell reaches the error boundary
 * above `cells`.
 *
 * @param render Renders the content of one cell.
 * @param options `shouldRecycle` keeps a cell's content and state with its list item.
 * @returns The factory, and the element that renders its cells.
 */
function useItemFactory<T>(
    render: (args: ItemFactoryRenderArgs<T>) => ReactNode,
    options?: ItemFactoryOptions,
): [factory: Gtk.SignalListItemFactory, cells: ReactNode] {
    const [{ store, factory }] = useState(createItemFactory);
    const shouldRecycle = options?.shouldRecycle ?? false;
    const cells = useMemo(
        () => (
            <ItemCells
                store={store}
                render={(record, bound) => render(itemArgs<T>(store, record, bound))}
                shouldRecycle={shouldRecycle}
            />
        ),
        [store, render, shouldRecycle],
    );

    return [factory, cells];
}

export { createCellStore, ItemCells, trackPosition, useItemFactory, type BoundItem, type CellRecord, type CellStore };
