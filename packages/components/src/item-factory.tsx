import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import type { SignalHandlerId } from "@gtkx/runtime";
import { reportDroppedInstanceClass } from "@gtkx/runtime/internal";
import * as Gtk from "@gtkx/gi/gtk";
import { createPortal, flushSync } from "@gtkx/react";
import { keepingFocus } from "@gtkx/react/internal";
import { createLogger, type Logger } from "@gtkx/utils";
import {
    memo,
    type ReactNode,
    Suspense,
    useInsertionEffect,
    useLayoutEffect,
    useMemo,
    useReducer,
    useState,
    useSyncExternalStore,
} from "react";
import type { HeaderFactoryRenderArgs, ItemFactoryOptions, ItemFactoryRenderArgs } from "./types.js";
import { passCellKeys } from "./internal/cell-keys.js";
import { clearCellNames, restoreCellNames } from "./internal/cell-names.js";
import { findItemView, isInert, type ItemView } from "./internal/item-view.js";
import { onNotify } from "./internal/notify.js";
import { type ItemObject, ItemObjectClass, sectionFor, subscribeItemValues } from "./list-model.js";

type CellHost = Gtk.ListItem | Gtk.ListHeader | Gtk.ColumnViewRow;

type PositionedHost = Gtk.ListItem | Gtk.ColumnViewRow;

type ContentHost = Gtk.ListItem | Gtk.ListHeader;

type BoundItem = {
    object: GObject.Object;
    row: Gtk.TreeListRow | null;
    section: ItemObject | null;
};

/** The widgets that React renders for a cell, which move from host to host with the item. */
type CellContent = {
    /** What React renders the cell's content into: a list item of no view, whose child the host shows. */
    holder: Gtk.ListItem;
    /** The child of the holder. */
    widget: Gtk.Widget | null;
    /** The expander around the content of a tree row, which a list component draws. */
    expander: Gtk.TreeExpander | null;
    /** What the cell last put into its host: the expander, or else the content. */
    shown: Gtk.Widget | null;
    /** The view whose row shows the content. */
    view: ItemView | null;
};

type ModelChange = {
    model: Gio.ListModel;
    position: number;
    removed: number;
    added: number;
};

/** What a host showed until GTK unbound it. */
type Unbound = {
    bound: BoundItem;
    position: number;
};

/** A cell, which stays with its item: GTK shows an item through one host after another. */
type CellRecord<H extends CellHost> = {
    key: string;
    host: H;
    /** `null` in a column view row, which holds no content. */
    content: CellContent | null;
    bound: BoundItem | null;
    unbound: Unbound | null;
    /** The position of the item while the cell is set aside. */
    position: number | null;
    keyedObject: GObject.Object | null;
    itemKey: string;
    /** The index that the cell's render last read, in a list component. */
    index: number | null;
    version: number;
    positionHandler: SignalHandlerId | null;
    expandedHandler: SignalHandlerId | null;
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
    /**
     * The cells whose host GTK took from their item, by item. The next host bound to the item takes the cell. Until
     * then a cell stays mounted only while its view is inert, since that view has no hosts at all.
     */
    aside: Map<GObject.Object, CellRecord<H>>;
    /** Stops following the model of each inert view that cells are set aside for. */
    watches: Map<ItemView, () => void>;
    version: number;
    listeners: Set<() => void>;
    outlets: number;
    closeValues: (() => void) | null;
    serial: number;
    hasCheckedOutlet: boolean;
    hasCommittedOutlet: boolean;
    isHost: (object: GObject.Object) => object is H;
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => number;
};

type CellRender<H extends CellHost> = (record: CellRecord<H>, bound: BoundItem) => ReactNode;

type ItemCellsProps<H extends CellHost> = {
    store: CellStore<H>;
    render: CellRender<H>;
    /** Renders the `GtkTreeExpander` around the content of a tree row, or `null` for a cell that has none. */
    renderExpander?: CellRender<H> | undefined;
    shouldRecycle: boolean;
};

type CellProps<H extends CellHost> = ItemCellsProps<H> & {
    record: CellRecord<H>;
    version: number;
};

type CellExpanderProps<H extends CellHost> = {
    store: CellStore<H>;
    record: CellRecord<H>;
    children: ReactNode;
};

type CellFactory<H extends CellHost> = {
    store: CellStore<H>;
    factory: Gtk.SignalListItemFactory;
};

const Cell = memo(CellImpl) as typeof CellImpl;
const log: Logger = createLogger("components");
/** The list item of each widget that a cell renders, for finding the item that a row of a view shows. */
const cellItems: WeakMap<Gtk.Widget, Gtk.ListItem> = new WeakMap();
/** Whether cells have changed since the last layout of a window that shows some. */
const frame = { hasChangedCells: false };
/** The host that GTK has set up since it last bound one, if any. */
const latestSetup: { host: CellHost | null } = { host: null };
const watchedRoots: WeakSet<Gtk.Root> = new WeakSet();
const watchedWidgets: WeakSet<Gtk.Widget> = new WeakSet();

const nextVersion = (version: number): number => version + 1;
const isListItem = (object: GObject.Object): object is Gtk.ListItem => object instanceof Gtk.ListItem;
const isListHeader = (object: GObject.Object): object is Gtk.ListHeader => object instanceof Gtk.ListHeader;
/**
 * Whether a host holds a cell's content. A column view row holds none: its store only applies props to bound rows, so
 * unbinding or tearing a row down needs no render.
 */
const hasContent = (host: CellHost): host is ContentHost => !(host instanceof Gtk.ColumnViewRow);
const unwrap = (object: GObject.Object): unknown => (object instanceof ItemObjectClass ? object.value : object);

/** Returns the item a cell passes to the app, which must be an instance of `itemClass` when one is given. */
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

function commitChangedCells(): void {
    if (frame.hasChangedCells) {
        frame.hasChangedCells = false;
        flushSync(() => {});
    }
}

/**
 * Commits the cells that GTK changes within a frame of the root's window before that frame is painted, once GTK has laid
 * it out. GTK lays the frame out again when their new content takes another size.
 */
function commitWithinFrames(root: Gtk.Root): void {
    const watchFrames = (): void => {
        root.getFrameClock()?.connect("layout", commitChangedCells, true);
    };

    root.connect("realize", watchFrames);
    watchFrames();
}

/** Follows the frames and the keyboard focus of the root of a widget that shows cells, once it is in one. */
function watchRoot(widget: Gtk.Widget): void {
    const root = widget.getRoot();

    if (root === null || watchedRoots.has(root)) {
        return;
    }

    watchedRoots.add(root);
    commitWithinFrames(root);

    if (root instanceof Gtk.Window) {
        passCellKeys(root);
    }
}

function changed<H extends CellHost>(store: CellStore<H>): void {
    store.version += 1;
    frame.hasChangedCells = true;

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
        if (!store.hasCommittedOutlet) {
            log.warn(
                "A factory from useItemFactory or useHeaderFactory set up a list cell, but the element the hook " +
                    "returned with it is not rendered, so the cell stays empty. Return that element from the " +
                    "component that calls the hook.",
            );
        }
    });
}

/** Creates a list item that no view shows, and calls `onChild` when React renders another widget into it. */
function createHolder(onChild: (child: Gtk.Widget | null) => void): Gtk.ListItem {
    const holder = new Gtk.ListItem();
    onNotify(holder, "child", () => {
        onChild(holder.getChild());
    });

    return holder;
}

function createRecord<H extends CellHost>(store: CellStore<H>, host: H): CellRecord<H> {
    store.serial += 1;
    const record: CellRecord<H> = {
        key: `gtkx-cell-${String(store.serial)}`,
        host,
        content: null,
        bound: null,
        unbound: null,
        position: null,
        keyedObject: null,
        itemKey: "",
        index: null,
        version: 0,
        positionHandler: null,
        expandedHandler: null,
    };

    if (hasContent(host)) {
        const content: CellContent = {
            holder: createHolder((widget) => {
                content.widget = widget;
                showContent(store, record);
            }),
            widget: null,
            expander: null,
            shown: null,
            view: null,
        };
        record.content = content;
    }

    return record;
}

function setupCell<H extends CellHost>(store: CellStore<H>, host: H): void {
    store.setup?.(host);
    store.prepare?.(host);
    store.records.set(host, createRecord(store, host));
    latestSetup.host = host;
    checkOutlet(store);
    changed(store);
}

/** Takes a cell's content out of its host, unless the host already shows another cell's. */
function leaveHost(host: ContentHost, content: CellContent): void {
    if (content.shown !== null && host.getChild() === content.shown) {
        host.setChild(null);
    }

    content.shown = null;
}

/** Puts a cell's content into the expander of its row, if it has one, and that into the host that shows its item. */
function showContent<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const { host, content } = record;

    if (content === null || !hasContent(host)) {
        return;
    }

    const shown = content.expander ?? content.widget;
    const isNew = content.shown !== shown;

    if (store.records.get(host) !== record) {
        if (isNew) {
            leaveHost(host, content);
        }
    } else if (isNew) {
        host.setChild(shown);
        content.shown = shown;
    }

    content.expander?.setChild(content.widget);

    if (isNew && content.shown !== null) {
        watchShown(store, record, content, content.shown);
    }
}

function enterView(content: CellContent, shown: Gtk.Widget): void {
    if (shown.getRoot() !== null) {
        content.view ??= findItemView(shown);
        watchRoot(shown);
    }
}

/**
 * Follows the widget a cell shows to the window that shows it, and sets the cell aside when the widget leaves that
 * window while still its host's child. GTK releases a row by taking it out of its view, but tears the row's list item
 * down only once nothing holds the row's widget, and JavaScript can hold it until the garbage collector runs, as after a
 * test query. A row that GTK binds to another item stays in its view, and a view that leaves its window or hides unbinds
 * and tears its list items down first.
 */
function watchShown<H extends CellHost>(
    store: CellStore<H>,
    record: CellRecord<H>,
    content: CellContent,
    shown: Gtk.Widget,
): void {
    enterView(content, shown);

    if (record.host instanceof Gtk.ListItem) {
        cellItems.set(shown, record.host);
    }

    if (watchedWidgets.has(shown)) {
        return;
    }

    watchedWidgets.add(shown);
    onNotify(shown, "root", () => {
        const { host } = record;

        if (shown.getRoot() !== null) {
            enterView(content, shown);
        } else if (record.bound !== null && hasContent(host) && host.getChild() === shown) {
            content.view = null;
            setAside(store, record);
        }
    });
}

/**
 * Returns the position of the item that a row of a list widget shows, through the widget a cell renders into it: the
 * row's own child, or in a column view the child of any of its cells, since some can be empty. It finds nothing in a
 * row without content or one that no factory of this package renders.
 */
function findRowPosition(row: Gtk.Widget): number | null {
    for (let child = row.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const content = cellItems.has(child) ? child : child.getFirstChild();
        const item = content === null ? undefined : cellItems.get(content);

        if (item !== undefined) {
            return item.getPosition();
        }
    }

    return null;
}

function releaseRow(record: CellRecord<CellHost>): void {
    if (record.expandedHandler !== null) {
        record.bound?.row?.disconnect(record.expandedHandler);
        record.expandedHandler = null;
    }
}

function releaseHost(record: CellRecord<CellHost>): void {
    releaseRow(record);

    if (record.positionHandler !== null) {
        record.host.disconnect(record.positionHandler);
        record.positionHandler = null;
    }
}

function toBoundItem(item: GObject.Object, host: CellHost): BoundItem {
    const row = item instanceof Gtk.TreeListRow ? item : null;
    const object = row?.getItem() ?? item;

    return { object, row, section: host instanceof Gtk.ListHeader ? sectionFor(object) : null };
}

/** The object whose content and state a cell keeps. */
const keyFor = ({ object, section }: BoundItem): GObject.Object => section ?? object;

/** Takes a cell from its host, and keeps what React has rendered for the next host that GTK binds to its item. */
function setAside<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const { content, unbound } = record;
    store.records.delete(record.host);
    releaseHost(record);

    if (content === null) {
        return;
    }

    if (unbound !== null) {
        record.bound = unbound.bound;
        record.position = unbound.position;
        record.unbound = null;
    }

    const object = record.bound === null ? null : keyFor(record.bound);

    if (object !== null && content.widget !== null) {
        store.aside.set(object, record);
    }

    changed(store);
}

/** Moves a cell that was set aside into the host that GTK has bound to its item. */
function takeCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>, host: H): void {
    const { host: previous, content } = record;

    if (content === null || !hasContent(previous)) {
        return;
    }

    keepingFocus(content.shown === null ? [] : [content.shown], () => {
        leaveHost(previous, content);
        content.view = null;
        record.host = host;
        store.records.set(host, record);
        showContent(store, record);
    });
}

/**
 * Binds a cell to the item that its host shows from now on. A row that is no longer in a tree gives up its expander
 * here, before React removes the expander with everything in it, the keyboard focus included.
 */
function bindRecord<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>, host: H, bound: BoundItem): void {
    const object = keyFor(bound);
    releaseRow(record);

    if (object !== record.keyedObject) {
        store.serial += 1;
        record.keyedObject = object;
        record.itemKey = String(store.serial);
    }

    record.bound = bound;
    record.unbound = null;
    record.position = null;

    if (bound.row === null) {
        setExpander(store, record, null);
    }

    if (store.aside.get(object) === record) {
        store.aside.delete(object);
        takeCell(store, record, host);
    }

    store.prepare?.(host);
    touch(store, record);
}

/**
 * Finds the cell for the item a host shows from now on: the one set aside for the item, or else the host's own. When a
 * list turns into a tree or back, GTK can bind a host to another item while the item it showed goes to another host, so
 * its cell is set aside for that one.
 */
function cellFor<H extends CellHost>(store: CellStore<H>, own: CellRecord<H>, bound: BoundItem): CellRecord<H> {
    const object = keyFor(bound);

    if (own.keyedObject === object) {
        return own;
    }

    const kept = store.aside.get(object);
    const isRearranged = own.unbound !== null && (own.unbound.bound.row === null) !== (bound.row === null);

    if (kept !== undefined || isRearranged) {
        setAside(store, own);
    }

    if (kept !== undefined || !isRearranged) {
        return kept ?? own;
    }

    const record = createRecord(store, own.host);
    store.records.set(own.host, record);

    return record;
}

function bindCell<H extends CellHost>(store: CellStore<H>, own: CellRecord<H>): void {
    const item = own.host.getItem();

    if (item === null) {
        return;
    }

    const bound = toBoundItem(item, own.host);
    reportDroppedInstanceClass(bound.object);
    bindRecord(store, cellFor(store, own, bound), own.host, bound);

    if (own.host instanceof Gtk.ColumnViewCell) {
        restoreCellNames(own.host);
    }
}

/**
 * Runs `bind` once an empty cell of a column view is in a window. GTK gives no access to the widget around the cell, so
 * a child that shows nothing tells when that widget enters the window.
 */
function bindInWindow(host: Gtk.ColumnViewCell, bind: () => void): void {
    const marker = new Gtk.Box();
    const enterWindow = (): void => {
        if (marker.getRoot() !== null) {
            host.setChild(null);
            bind();
        }
    };

    host.setChild(marker);
    onNotify(marker, "root", enterWindow);
    enterWindow();
}

/**
 * Binds the cell of a host. When a column view is shown, returns to a window or gets another factory, GTK binds each
 * cell right as it sets it up, those of the rows it has released included for as long as JavaScript holds them. A
 * released row never enters a window again, so a cell bound that way waits until it is in one, where the cells of the
 * view's rows already are. The only cell of a new row waits too, until GTK puts the row into the view.
 */
function bindHost<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const { host } = record;
    const isBoundAtSetup = latestSetup.host === host;
    latestSetup.host = null;

    if (isBoundAtSetup && host instanceof Gtk.ColumnViewCell) {
        bindInWindow(host, () => {
            withRecord(store, host, bindCell);
        });
    } else {
        bindCell(store, record);
    }
}

function unbindCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const { host, bound } = record;
    releaseRow(record);
    record.bound = null;

    if (host instanceof Gtk.ColumnViewCell) {
        clearCellNames(host);
    }

    if (bound !== null && record.content !== null) {
        record.unbound = { bound, position: host instanceof Gtk.ListHeader ? host.getStart() : host.getPosition() };
        touch(store, record);
    }
}

/**
 * GTK tears down the host of a row that left its view, and every host of a view that hides or leaves its window. A host
 * whose cell still waits for a window gives up the child that would tell of it, which refers back to the host.
 */
function teardownCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const { host, content } = record;
    setAside(store, record);

    if (hasContent(host) && record.keyedObject === null) {
        host.setChild(null);
    }

    if (content !== null && content.widget !== null && content.view !== null) {
        followModel(store, content.view);
    }
}

/**
 * Gives the cells set aside to the hosts that already show their items. When a change of the model replaces a row, GTK
 * can bind the new one before it releases the old one, whose cell the new row's host then could not take yet.
 */
function handOverCells<H extends CellHost>(store: CellStore<H>): void {
    for (const own of [...store.records.values()]) {
        const { bound, content } = own;
        const kept = bound === null ? undefined : store.aside.get(keyFor(bound));

        if (bound !== null && kept !== undefined && content?.widget === null) {
            releaseHost(own);
            bindRecord(store, kept, own.host, bound);
        }
    }
}

/** Whether a cell without a host stays mounted: its view has torn down every host and still holds the item. */
function isKept({ content }: CellRecord<CellHost>): boolean {
    return content !== null && content.view !== null && isInert(content.view);
}

/** Forgets the cells set aside that no host has taken by the time React has unmounted them. */
function dropCells<H extends CellHost>(store: CellStore<H>): void {
    for (const [object, record] of store.aside) {
        if (!isKept(record)) {
            store.aside.delete(object);
        }
    }

    for (const [view, stop] of store.watches) {
        if (!isInert(view)) {
            stop();
            store.watches.delete(view);
        }
    }
}

function dropView<H extends CellHost>(store: CellStore<H>, view: ItemView): void {
    for (const [object, { content }] of store.aside) {
        if (content?.view === view) {
            store.aside.delete(object);
        }
    }

    store.watches.get(view)?.();
    store.watches.delete(view);
    changed(store);
}

/** Forgets every cell set aside, once the component that renders the cells unmounts. */
function closeStore<H extends CellHost>(store: CellStore<H>): void {
    store.aside.clear();

    for (const stop of store.watches.values()) {
        stop();
    }

    store.watches.clear();
}

/**
 * Drops the cells set aside for an inert view whose items leave its model, since GTK binds and unbinds none of that
 * view's list items. As in a view on screen, an item keeps its cell when the change that removes it also adds it again,
 * and a header, whose position is that of its section's first item, when the item that follows is of the same section.
 */
function followModel<H extends CellHost>(store: CellStore<H>, view: ItemView): void {
    const model = view.getModel();

    if (model === null || store.watches.has(view)) {
        return;
    }

    const itemsHandler = model.connect("items-changed", (position, removed, added) => {
        followItems(store, view, { model, position, removed, added });
    });
    const modelHandler = view.connect("notify::model", () => {
        dropView(store, view);
    });

    store.watches.set(view, () => {
        model.disconnect(itemsHandler);
        view.disconnect(modelHandler);
    });
}

function followItems<H extends CellHost>(
    store: CellStore<H>,
    view: ItemView,
    { model, position, removed, added }: ModelChange,
): void {
    const lost: Set<CellRecord<H>> = new Set();

    for (const record of store.aside.values()) {
        if (record.content?.view !== view || record.position === null || record.position < position) {
            continue;
        }

        if (record.position < position + removed) {
            lost.add(record);
        } else {
            record.position += added - removed;
        }
    }

    const [sample] = lost;

    if (sample === undefined) {
        return;
    }

    for (let index = position; lost.size > 0 && index <= position + added; index++) {
        const item = model.getItem(index);
        const bound = item === null ? null : toBoundItem(item, sample.host);
        const record = bound === null ? undefined : store.aside.get(keyFor(bound));

        if (record !== undefined && lost.delete(record)) {
            record.bound = bound;
            record.position = index;
            touch(store, record);
        }
    }

    for (const { bound } of lost) {
        if (bound !== null) {
            store.aside.delete(keyFor(bound));
        }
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

    for (const record of [...store.records.values(), ...store.aside.values()]) {
        if (isBoundTo(record, objects)) {
            record.version += 1;
            isChanged = true;
        }
    }

    if (isChanged) {
        changed(store);
    }
}

function commitOutlet<H extends CellHost>(store: CellStore<H>): void {
    store.hasCommittedOutlet = true;
}

function openOutlet<H extends CellHost>(store: CellStore<H>): () => void {
    store.outlets += 1;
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

/** The position of a cell's item in its view. */
function getPosition({ host, position }: CellRecord<PositionedHost>): number {
    return position ?? host.getPosition();
}

/** Subscribes the cell to its host's position, so that a cell whose render reads the position follows it. */
function trackPosition<H extends PositionedHost>(store: CellStore<H>, record: CellRecord<H>): void {
    record.positionHandler ??= record.host.connect("notify::position", () => {
        touch(store, record);
    });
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
                withRecord(store, object, bindHost);
            },
            onUnbind: (object) => {
                withRecord(store, object, unbindCell);
            },
            onTeardown: (object) => {
                withRecord(store, object, teardownCell);
            },
        },
        records: new Map(),
        aside: new Map(),
        watches: new Map(),
        version: 0,
        listeners: new Set(),
        outlets: 0,
        closeValues: null,
        serial: 0,
        hasCheckedOutlet: false,
        hasCommittedOutlet: false,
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
 * effect renders the cells again before GTK paints. An insertion effect notes that the cells are rendered, since React
 * runs no layout effects in a hidden `Activity`.
 */
function useCellRecords<H extends CellHost>(store: CellStore<H>): CellRecord<H>[] {
    const version = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const [, renderAgain] = useReducer(nextVersion, 0);

    useInsertionEffect(() => {
        commitOutlet(store);
    }, [store]);

    useLayoutEffect(() => {
        if (store.getSnapshot() !== version) {
            renderAgain();
        }
    });

    useLayoutEffect(() => openOutlet(store), [store]);

    return store.records.values().toArray();
}

function setExpander<H extends CellHost>(
    store: CellStore<H>,
    record: CellRecord<H>,
    expander: Gtk.TreeExpander | null,
): void {
    const { content } = record;

    if (content !== null && content.expander !== expander) {
        keepingFocus(content.widget === null ? [] : [content.widget], () => {
            content.expander?.setChild(null);
            content.expander = expander;
            showContent(store, record);
        });
    }
}

/**
 * Renders the expander of a tree row on its own and puts the cell's content into it, so that the content keeps its
 * state when a list turns into a tree or back.
 */
function CellExpander<H extends CellHost>({ store, record, children }: CellExpanderProps<H>): ReactNode {
    const [holder] = useState(() =>
        createHolder((expander) => {
            setExpander(store, record, expander instanceof Gtk.TreeExpander ? expander : null);
        }),
    );

    return createPortal(children, holder);
}

/**
 * Portals a cell's content into its holder, inside a `Suspense` boundary of its own, so that content that suspends
 * hides neither the list nor its other cells. The expander comes first, for React to place it before the content.
 */
function CellImpl<H extends CellHost>(props: CellProps<H>): ReactNode {
    const { store, record, render, renderExpander, shouldRecycle } = props;
    const { bound, content } = record;

    if (content === null) {
        return null;
    }

    const expander = bound === null ? null : renderExpander?.(record, bound);

    return (
        <>
            {expander != null && (
                <CellExpander store={store} record={record}>
                    {expander}
                </CellExpander>
            )}
            {createPortal(
                <Suspense key={shouldRecycle ? undefined : record.itemKey}>
                    {bound === null ? null : render(record, bound)}
                </Suspense>,
                content.holder,
                record.key,
            )}
        </>
    );
}

/**
 * Renders the store's cells, those of an inert view included. In development React keeps the stack that created each
 * element, and a stack keeps the array whose `map` it runs in, so `records.map` would keep every cell of that render
 * alive, removed ones included.
 */
function ItemCells<H extends CellHost>({ store, render, renderExpander, shouldRecycle }: ItemCellsProps<H>): ReactNode {
    const records = [...useCellRecords(store), ...store.aside.values().filter(isKept)];

    useInsertionEffect(
        () => () => {
            closeStore(store);
        },
        [store],
    );

    useLayoutEffect(() => {
        dropCells(store);
    });

    return Array.from(records, (record) => (
        <Cell
            key={record.key}
            store={store}
            record={record}
            version={record.version}
            render={render}
            renderExpander={renderExpander}
            shouldRecycle={shouldRecycle}
        />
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

            return getPosition(record);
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
 * GTK keeps a list item for each of about 200 items around the visible rows and binds it to another item as the list
 * scrolls or changes. By default a cell's content is keyed by its item, so its state stays with the item while GTK keeps
 * the item bound, and a list item bound to another item mounts new content with new widgets. With `shouldRecycle`, the
 * content and its state stay with the list item, and a rebind renders it again in place; state that belongs to the item
 * must then be kept outside the cell. A cell renders again when its list item is bound to another item, when its
 * `ItemObject` gets a new value, and, if its render read `position`, when its row moves. Cells that GTK binds within a
 * frame commit before that frame is painted, together with the other updates that are pending in it.
 *
 * A cell unmounts when its row leaves the list, even while JavaScript still holds the row, as after a test query. A cell
 * whose content renders no widget unmounts only when GTK tears its list item down, which for a held row waits for the
 * garbage collector. GTK tears down every list item of a view that hides or goes to another parent. The cells stay
 * mounted then, with their state and widgets, until their items leave the model, and GTK's new list items show them;
 * only a cell that renders no widget mounts again.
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
    getPosition,
    handOverCells,
    isListItem,
    ItemCells,
    requireItem,
    touch,
    trackExpanded,
    trackPosition,
    useCellRecords,
    useHeaderFactory,
    useItemFactory,
    watchRoot,
    type BoundItem,
    type CellRecord,
    type CellStore,
    type CellStoreOptions,
};
