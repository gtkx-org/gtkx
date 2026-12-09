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
import type { HeaderFactoryRenderArgs, ItemFactoryOptions, ItemFactoryRenderArgs } from "./types.js";
import { type ItemObject, ItemObjectClass, sectionOf, subscribeItemValues } from "./list-model.js";

type CellHost = Gtk.ListItem | Gtk.ListHeader;

type BoundItem = {
    object: GObject.Object;
    row: Gtk.TreeListRow | null;
    section: ItemObject | null;
};

type CellRecord<H extends CellHost> = {
    key: string;
    host: H;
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

type CellStore<H extends CellHost> = {
    handlers: CellHandlers;
    records: Map<H, CellRecord<H>>;
    snapshot: CellRecord<H>[] | null;
    listeners: Set<() => void>;
    outlets: number;
    serial: number;
    hasCheckedOutlet: boolean;
    isHost: (object: GObject.Object) => object is H;
    prepare: ((host: H) => void) | undefined;
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => CellRecord<H>[];
};

type CellRender<H extends CellHost> = (record: CellRecord<H>, bound: BoundItem) => ReactNode;

type ItemCellsProps<H extends CellHost> = {
    store: CellStore<H>;
    render: CellRender<H>;
    shouldRecycle: boolean;
};

type CellProps<H extends CellHost> = Omit<ItemCellsProps<H>, "store"> & {
    record: CellRecord<H>;
    version: number;
};

type CellFactory<H extends CellHost> = {
    store: CellStore<H>;
    factory: Gtk.SignalListItemFactory;
};

const Cell = memo(CellImpl) as typeof CellImpl;
const log: Logger = createLogger("components");

const nextVersion = (version: number): number => version + 1;
const isListItem = (object: GObject.Object): object is Gtk.ListItem => object instanceof Gtk.ListItem;
const isListHeader = (object: GObject.Object): object is Gtk.ListHeader => object instanceof Gtk.ListHeader;
const unwrap = (object: GObject.Object): unknown => (object instanceof ItemObjectClass ? object.value : object);

function changed<H extends CellHost>(store: CellStore<H>): void {
    store.snapshot = null;

    for (const listener of store.listeners) {
        listener();
    }
}

function touch<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    record.version += 1;
    changed(store);
}

function checkOutlet<H extends CellHost>(store: CellStore<H>): void {
    if (process.env.NODE_ENV === "production" || store.hasCheckedOutlet) {
        return;
    }

    store.hasCheckedOutlet = true;
    queueMicrotask(() => {
        if (store.outlets === 0) {
            log.warn(
                "A factory from useItemFactory or useHeaderFactory set up a list cell, but the element the hook " +
                    "returned with it is not rendered, so the cell stays empty. Return that element from the " +
                    "component that calls the hook.",
            );
        }
    });
}

function setupCell<H extends CellHost>(store: CellStore<H>, host: H): void {
    store.prepare?.(host);
    store.serial += 1;
    store.records.set(host, {
        key: `gtkx-cell-${String(store.serial)}`,
        host,
        bound: null,
        keyedObject: null,
        itemKey: "",
        version: 0,
        positionHandler: null,
    });
    checkOutlet(store);
    changed(store);
}

function bindCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const item = record.host.getItem();

    if (item === null) {
        return;
    }

    const row = item instanceof Gtk.TreeListRow ? item : null;
    const object = row?.getItem() ?? item;
    const section = record.host instanceof Gtk.ListHeader ? sectionOf(object) : null;
    const keyedObject = section ?? object;

    if (keyedObject !== record.keyedObject) {
        store.serial += 1;
        record.keyedObject = keyedObject;
        record.itemKey = String(store.serial);
    }

    record.bound = { object, row, section };
    store.prepare?.(record.host);
    touch(store, record);
}

function unbindCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    record.bound = null;
    touch(store, record);
}

function teardownCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    store.records.delete(record.host);

    if (record.positionHandler !== null) {
        record.host.disconnect(record.positionHandler);
    }

    changed(store);
}

function withRecord<H extends CellHost>(
    store: CellStore<H>,
    object: GObject.Object,
    run: (store: CellStore<H>, record: CellRecord<H>) => void,
): void {
    const record = store.isHost(object) ? store.records.get(object) : undefined;

    if (record !== undefined) {
        run(store, record);
    }
}

function isBoundTo({ bound }: CellRecord<CellHost>, objects: ReadonlySet<GObject.Object>): boolean {
    return bound !== null && (objects.has(bound.object) || (bound.section !== null && objects.has(bound.section)));
}

function refreshValues<H extends CellHost>(store: CellStore<H>, objects: ReadonlySet<GObject.Object>): void {
    let isChanged = false;

    for (const record of store.records.values()) {
        if (isBoundTo(record, objects)) {
            record.version += 1;
            isChanged = true;
        }
    }

    if (isChanged) {
        changed(store);
    }
}

function openOutlet<H extends CellHost>(store: CellStore<H>): () => void {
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
function trackPosition(store: CellStore<Gtk.ListItem>, record: CellRecord<Gtk.ListItem>): void {
    record.positionHandler ??= record.host.connect("notify::position", () => {
        touch(store, record);
    });
}

function createCellStore<H extends CellHost>(
    isHost: (object: GObject.Object) => object is H,
    prepare?: (host: H) => void,
): CellStore<H> {
    const store: CellStore<H> = {
        handlers: {
            onSetup: (object) => {
                if (isHost(object)) {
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
        isHost,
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
function useCellRecords<H extends CellHost>(store: CellStore<H>): CellRecord<H>[] {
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
 * Portals a cell's content into its list item or header, inside a `Suspense` boundary of its own. GTK tears down the
 * cells of a list view it hides, so content that suspended to a boundary above the list would be set up and suspend
 * again each time that boundary revealed the list.
 */
function CellImpl<H extends CellHost>({ record, render, shouldRecycle }: CellProps<H>): ReactNode {
    const content = record.bound === null ? null : render(record, record.bound);

    return createPortal(
        <Suspense key={shouldRecycle ? undefined : record.itemKey}>{content}</Suspense>,
        record.host,
        record.key,
    );
}

function ItemCells<H extends CellHost>({ store, render, shouldRecycle }: ItemCellsProps<H>): ReactNode {
    return useCellRecords(store).map((record) => (
        <Cell key={record.key} record={record} version={record.version} render={render} shouldRecycle={shouldRecycle} />
    ));
}

function createCellFactory<H extends CellHost>(isHost: (object: GObject.Object) => object is H): CellFactory<H> {
    const store = createCellStore(isHost);
    const factory = new Gtk.SignalListItemFactory();
    factory.connect("setup", store.handlers.onSetup);
    factory.connect("bind", store.handlers.onBind);
    factory.connect("unbind", store.handlers.onUnbind);
    factory.connect("teardown", store.handlers.onTeardown);

    return { store, factory };
}

function itemArgs<T>(
    store: CellStore<Gtk.ListItem>,
    record: CellRecord<Gtk.ListItem>,
    { object, row }: BoundItem,
): ItemFactoryRenderArgs<T> {
    const listItem = record.host;

    return {
        item: unwrap(object) as T,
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
    const [{ store, factory }] = useState(() => createCellFactory(isListItem));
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

function headerArgs<T, S>(listHeader: Gtk.ListHeader, { object, section }: BoundItem): HeaderFactoryRenderArgs<T, S> {
    return { item: unwrap(object) as T, section: section?.value as S | undefined, listHeader };
}

/**
 * Returns a `Gtk.SignalListItemFactory` whose section headers React renders, and the element that renders them. Pass
 * the factory as a list view's or column view's `headerFactory`, and return `headers` anywhere in the component's
 * output, as with {@link useItemFactory}. The view shows headers when its model is a `Gtk.SectionModel`: a model from
 * {@link useFlattenListModel}, or another one such as a `Gtk.SortListModel` with a section sorter.
 *
 * The factory never changes. `headers` changes when `render` changes, and then every header renders again, so keep
 * `render` stable with the React Compiler or `useCallback`. A header's content and its state stay with its section,
 * or with the section's first item when the model is not from {@link useFlattenListModel}. A header renders again
 * when GTK binds it again, and when the value of its section or of its first item changes. `render` must not call
 * hooks: put them in a component that `render` returns.
 *
 * @param render Renders the content of one header.
 * @returns The factory, and the element that renders its headers.
 */
function useHeaderFactory<T, S = undefined>(
    render: (args: HeaderFactoryRenderArgs<T, S>) => ReactNode,
): [factory: Gtk.SignalListItemFactory, headers: ReactNode] {
    const [{ store, factory }] = useState(() => createCellFactory(isListHeader));
    const headers = useMemo(
        () => (
            <ItemCells
                store={store}
                render={(record, bound) => render(headerArgs<T, S>(record.host, bound))}
                shouldRecycle={false}
            />
        ),
        [store, render],
    );

    return [factory, headers];
}

export {
    createCellStore,
    isListItem,
    ItemCells,
    trackPosition,
    useHeaderFactory,
    useItemFactory,
    type BoundItem,
    type CellRecord,
    type CellStore,
};
