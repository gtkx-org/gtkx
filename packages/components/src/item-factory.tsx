import type * as GObject from "@gtkx/gi/gobject";
import type { SignalHandlerId } from "@gtkx/runtime";
import { reportDroppedInstanceClass } from "@gtkx/runtime/internal";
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
import { type ItemObject, ItemObjectClass, sectionFor, subscribeItemValues } from "./list-model.js";

type CellHost = Gtk.ListItem | Gtk.ListHeader | Gtk.ColumnViewRow;

type PositionedHost = Gtk.ListItem | Gtk.ColumnViewRow;

type ContentHost = Gtk.ListItem | Gtk.ListHeader;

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
    expandedHandler: SignalHandlerId | null;
    childHandler: SignalHandlerId | null;
    content: CellContent | null;
};

/** The widget a cell renders into its host, and the handler that follows its root. */
type CellContent = {
    widget: Gtk.Widget;
    rootHandler: SignalHandlerId;
};

type CellHandlers = {
    onSetup: (object: GObject.Object) => void;
    onBind: (object: GObject.Object) => void;
    onUnbind: (object: GObject.Object) => void;
    onTeardown: (object: GObject.Object) => void;
};

/** Work on a store's hosts: `setup` once for each new host, `prepare` then and on each bind. */
type CellStoreOptions<H extends CellHost> = {
    setup?: ((host: H) => void) | undefined;
    prepare?: ((host: H) => void) | undefined;
};

type CellStore<H extends CellHost> = CellStoreOptions<H> & {
    handlers: CellHandlers;
    records: Map<H, CellRecord<H>>;
    version: number;
    listeners: Set<() => void>;
    outlets: number;
    closeValues: (() => void) | null;
    serial: number;
    hasCheckedOutlet: boolean;
    hasOpenedOutlet: boolean;
    isHost: (object: GObject.Object) => object is H;
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => number;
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
/** The list item of each widget that a cell renders, for finding the item that a row of a view shows. */
const cellItems: WeakMap<Gtk.Widget, Gtk.ListItem> = new WeakMap();

const nextVersion = (version: number): number => version + 1;
const isListItem = (object: GObject.Object): object is Gtk.ListItem => object instanceof Gtk.ListItem;
const isListHeader = (object: GObject.Object): object is Gtk.ListHeader => object instanceof Gtk.ListHeader;
/**
 * Whether a host holds a cell's content. A column view row holds none: its store only applies props to bound rows, so
 * unbinding or tearing a row down needs no render.
 */
const hasContent = (host: CellHost): host is ContentHost => !(host instanceof Gtk.ColumnViewRow);
const unwrap = (object: GObject.Object): unknown => (object instanceof ItemObjectClass ? object.value : object);

/** Returns the item a cell hands to the app, which must be an instance of `itemClass` when one is given. */
function requireItem<T>(
    caller: string,
    item: unknown,
    itemClass: (abstract new (...args: never[]) => T) | undefined,
): T {
    if (itemClass === undefined) {
        return item as T;
    }

    if (!(item instanceof itemClass)) {
        throw new TypeError(`${caller}: the model holds an item that is not an instance of ${itemClass.name}`);
    }

    return item;
}

function changed<H extends CellHost>(store: CellStore<H>): void {
    store.version += 1;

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
        if (!store.hasOpenedOutlet) {
            log.warn(
                "A factory from useItemFactory or useHeaderFactory set up a list cell, but the element the hook " +
                    "returned with it is not rendered, so the cell stays empty. Return that element from the " +
                    "component that calls the hook.",
            );
        }
    });
}

function setupCell<H extends CellHost>(store: CellStore<H>, host: H): void {
    store.setup?.(host);
    store.prepare?.(host);
    store.serial += 1;
    const record: CellRecord<H> = {
        key: `gtkx-cell-${String(store.serial)}`,
        host,
        bound: null,
        keyedObject: null,
        itemKey: "",
        version: 0,
        positionHandler: null,
        expandedHandler: null,
        childHandler: null,
        content: null,
    };
    store.records.set(host, record);
    watchContent(store, record);
    checkOutlet(store);
    changed(store);
}

function unwatchChild(record: CellRecord<CellHost>): void {
    if (record.content !== null) {
        record.content.widget.disconnect(record.content.rootHandler);
        cellItems.delete(record.content.widget);
    }

    record.content = null;
}

/** Follows the root of the widget a cell renders into its host, until the host gets another child. */
function watchChild<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>, host: ContentHost): void {
    unwatchChild(record);
    const widget = host.getChild();

    if (widget === null) {
        return;
    }

    const rootHandler = widget.connect("notify::root", () => {
        if (widget.getRoot() === null && host.getChild() === widget) {
            teardownCell(store, record);
        }
    });
    record.content = { widget, rootHandler };

    if (host instanceof Gtk.ListItem) {
        cellItems.set(widget, host);
    }
}

/**
 * Returns the position of the item that a row of a list widget shows, through the widget a cell renders into it: the
 * row's own child, or the child of the row's first cell in a column view. It finds nothing in a row that no factory of
 * this package renders.
 */
function findRowPosition(row: Gtk.Widget): number | null {
    for (let widget = row.getFirstChild(); widget !== null; widget = widget.getFirstChild()) {
        const item = cellItems.get(widget);

        if (item !== undefined) {
            return item.getPosition();
        }
    }

    return null;
}

/**
 * Tears a cell down when the widget it renders leaves the window while still its host's child. GTK releases a row by
 * taking it out of its view, but tears the row's list item down only once nothing holds the row's widget, and
 * JavaScript can hold it until the garbage collector runs, as after a test query. A row that GTK binds to another item
 * stays in its view, and a view that leaves its window or hides tears its list items down first.
 */
function watchContent<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const { host } = record;

    if (hasContent(host)) {
        record.childHandler = host.connect("notify::child", () => {
            watchChild(store, record, host);
        });
        watchChild(store, record, host);
    }
}

function releaseRow(record: CellRecord<CellHost>): void {
    if (record.expandedHandler !== null) {
        record.bound?.row?.disconnect(record.expandedHandler);
        record.expandedHandler = null;
    }
}

function bindCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const item = record.host.getItem();

    if (item === null) {
        return;
    }

    releaseRow(record);

    const row = item instanceof Gtk.TreeListRow ? item : null;
    const object = row?.getItem() ?? item;
    reportDroppedInstanceClass(object);
    const section = record.host instanceof Gtk.ListHeader ? sectionFor(object) : null;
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
    releaseRow(record);
    record.bound = null;

    if (hasContent(record.host)) {
        touch(store, record);
    }
}

function teardownCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    store.records.delete(record.host);
    releaseRow(record);
    unwatchChild(record);

    for (const handler of [record.positionHandler, record.childHandler]) {
        if (handler !== null) {
            record.host.disconnect(handler);
        }
    }

    if (hasContent(record.host)) {
        changed(store);
    }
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
    store.hasOpenedOutlet = true;
    store.closeValues ??= subscribeItemValues((objects) => {
        refreshValues(store, objects);
    });

    return () => {
        store.outlets -= 1;

        if (store.outlets === 0) {
            store.closeValues?.();
            store.closeValues = null;
        }
    };
}

/** Subscribes the cell to its host's position, so that a cell whose render reads the position follows it. */
function trackPosition<H extends PositionedHost>(store: CellStore<H>, record: CellRecord<H>): void {
    record.positionHandler ??= record.host.connect("notify::position", () => {
        touch(store, record);
    });
}

/** Renders the cells that read their position again, for positions that change without their hosts moving. */
function refreshPositions<H extends PositionedHost>(store: CellStore<H>): void {
    for (const record of store.records.values()) {
        if (record.positionHandler !== null) {
            touch(store, record);
        }
    }
}

/**
 * Subscribes the cell to the expansion of its bound tree row until the host is bound to another item: the cell
 * renders again, and `onToggle` runs first, each time the row expands or collapses.
 */
function trackExpanded<H extends CellHost>(
    store: CellStore<H>,
    record: CellRecord<H>,
    onToggle?: (row: Gtk.TreeListRow) => void,
): void {
    const row = record.bound?.row ?? null;

    if (row === null || record.expandedHandler !== null) {
        return;
    }

    record.expandedHandler = row.connect("notify::expanded", () => {
        onToggle?.(row);
        touch(store, record);
    });
}

function createCellStore<H extends CellHost>(
    isHost: (object: GObject.Object) => object is H,
    options?: CellStoreOptions<H>,
): CellStore<H> {
    const store: CellStore<H> = {
        ...options,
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
        version: 0,
        listeners: new Set(),
        outlets: 0,
        closeValues: null,
        serial: 0,
        hasCheckedOutlet: false,
        hasOpenedOutlet: false,
        isHost,
        subscribe: (listener) => {
            store.listeners.add(listener);

            return () => {
                store.listeners.delete(listener);
            };
        },
        getSnapshot: () => store.version,
    };

    return store;
}

/**
 * Reads the store's cells. The store's version is the snapshot, so that React compares a number after each of the
 * many changes a frame of binds makes, and lists the cells only when it renders. GTK can set cells up while React
 * commits the component that renders them, before the store subscription React makes after the commit, so a layout
 * effect renders the cells again before GTK paints.
 */
function useCellRecords<H extends CellHost>(store: CellStore<H>): CellRecord<H>[] {
    const version = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const [, renderAgain] = useReducer(nextVersion, 0);

    useLayoutEffect(() => {
        if (store.getSnapshot() !== version) {
            renderAgain();
        }
    });

    useLayoutEffect(() => openOutlet(store), [store]);

    return store.records.values().toArray();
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

/**
 * Renders the store's cells. In development React keeps the stack that created each element, and a stack keeps the
 * array whose `map` it runs in, so `records.map` would keep every cell of that render alive, removed ones included.
 */
function ItemCells<H extends CellHost>({ store, render, shouldRecycle }: ItemCellsProps<H>): ReactNode {
    return Array.from(useCellRecords(store), (record) => (
        <Cell key={record.key} record={record} version={record.version} render={render} shouldRecycle={shouldRecycle} />
    ));
}

function createCellFactory<H extends CellHost>(
    isHost: (object: GObject.Object) => object is H,
    options?: CellStoreOptions<H>,
): CellFactory<H> {
    const store = createCellStore(isHost, options);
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
    itemClass: (abstract new (...args: never[]) => T) | undefined,
): ItemFactoryRenderArgs<T> {
    const listItem = record.host;

    return {
        item: requireItem("useItemFactory", unwrap(object), itemClass),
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
 * moves. A cell unmounts when its row leaves the list, even while JavaScript still holds the row, as after a test
 * query. A cell whose content renders no widget unmounts only when GTK tears its list item down, which for a held row
 * waits for the garbage collector.
 *
 * `render` is called inside a cell component GTKX owns, so it must not call hooks: put them in a component that
 * `render` returns. Each cell has its own `Suspense` boundary, and an error in a cell reaches the error boundary
 * above `cells`.
 *
 * @param render Renders the content of one cell.
 * @param options `itemClass` types and checks the items, and `shouldRecycle` keeps a cell's content and state with its
 * list item.
 * @returns The factory, and the element that renders its cells.
 */
function useItemFactory<T>(
    render: (args: ItemFactoryRenderArgs<T>) => ReactNode,
    options?: ItemFactoryOptions<T>,
): [factory: Gtk.SignalListItemFactory, cells: ReactNode] {
    const [{ store, factory }] = useState(() => createCellFactory(isListItem));
    const itemClass = options?.itemClass;
    const shouldRecycle = options?.shouldRecycle ?? false;
    const cells = useMemo(
        () => (
            <ItemCells
                store={store}
                render={(record, bound) => render(itemArgs(store, record, bound, itemClass))}
                shouldRecycle={shouldRecycle}
            />
        ),
        [store, render, itemClass, shouldRecycle],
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
    createCellFactory,
    createCellStore,
    findRowPosition,
    isListItem,
    ItemCells,
    refreshPositions,
    requireItem,
    trackExpanded,
    trackPosition,
    useCellRecords,
    useHeaderFactory,
    useItemFactory,
    type BoundItem,
    type CellRecord,
    type CellStore,
    type CellStoreOptions,
};
