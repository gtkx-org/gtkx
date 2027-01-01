import type * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import type { SignalHandlerId } from "@gtkx/runtime";
import * as Gtk from "@gtkx/gi/gtk";
import { createPortal, flushSync } from "@gtkx/react";
import { afterRendering, getFocusPath, keepingFocus } from "@gtkx/react/internal";
import { keepWrapper, reportDroppedInstanceClass } from "@gtkx/runtime/internal";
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
import { isWaitingForRow, type RowTracker } from "./internal/list-focus.js";
import { onNotify } from "./internal/notify.js";
import { openCells, sectionFor } from "./internal/shown-rows.js";
import { type ItemObject, ItemObjectClass } from "./list-model.js";

type CellHost = Gtk.ListItem | Gtk.ListHeader | Gtk.ColumnViewRow;
type PositionedHost = Gtk.ListItem | Gtk.ColumnViewRow;
type ContentHost = Gtk.ListItem | Gtk.ListHeader;

type BoundItem = {
    object: GObject.Object;
    row: Gtk.TreeListRow | null;
    section: ItemObject | null;
};

type CellContent = {
    holder: Gtk.ListItem;
    widget: Gtk.Widget | null;
    expander: Gtk.TreeExpander | null;
    shown: Gtk.Widget | null;
    view: ItemView | null;
};

type ModelChange = {
    model: Gio.ListModel;
    position: number;
    removed: number;
    added: number;
};

type Unbound = {
    bound: BoundItem;
    position: number;
};

type CellRecord<H extends CellHost> = {
    key: string;
    host: H;
    content: CellContent | null;
    bound: BoundItem | null;
    unbound: Unbound | null;
    position: number | null;
    keyedObject: GObject.Object | null;
    itemKey: string;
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

type CellStoreOptions<H extends CellHost> = {
    setup?: ((host: H) => void) | undefined;
    prepare?: ((host: H) => void) | undefined;
};

type CellStore<H extends CellHost> = CellStoreOptions<H> & {
    handlers: CellHandlers;
    records: Map<H, CellRecord<H>>;
    aside: Map<GObject.Object, CellRecord<H>>;
    unrendered: Set<CellRecord<H>>;
    watches: Map<ItemView, () => void>;
    version: number;
    listeners: Set<() => void>;
    outlets: number;
    closeCells: (() => void) | null;
    serial: number;
    hasCheckedOutlet: boolean;
    hasCommittedOutlet: boolean;
    hasCommittedHook: boolean;
    hasWarnedHost: boolean;
    hasLostFocus: boolean;
    shouldRecycle: boolean;
    isHost: (object: GObject.Object) => object is H;
    announce: () => void;
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => number;
};

type CellRender<H extends CellHost, V> = (record: CellRecord<H>, bound: BoundItem, value: V) => ReactNode;

type CellValues<V> = {
    getValue: (bound: BoundItem) => V | null;
    isSameValue: (previous: V, next: V) => boolean;
};

type BoundValues = {
    item: unknown;
    section: unknown;
};

type ItemCellsProps<H extends CellHost, V> = {
    store: CellStore<H>;
    values: CellValues<V>;
    render: CellRender<H, V>;
    renderExpander?: CellRender<H, V> | undefined;
    shouldRecycle: boolean;
};

type CellProps<H extends CellHost, V> = ItemCellsProps<H, V> & {
    record: CellRecord<H>;
    version: number;
    value: V | null;
};

type CellExpanderProps<H extends CellHost> = {
    store: CellStore<H>;
    record: CellRecord<H>;
    children: ReactNode;
};

type RowFinder = {
    hasItem: (item: GObject.Object) => boolean;
    findPosition: (object: GObject.Object) => number;
};

type CellFactory<H extends CellHost> = {
    store: CellStore<H>;
    factory: Gtk.SignalListItemFactory;
};

const Cell = memo(CellImpl, isSameCell) as typeof CellImpl;
const log: Logger = createLogger("components");
const cellItems: WeakMap<Gtk.Widget, Gtk.ListItem> = new WeakMap();
const cellHeaders: WeakMap<Gtk.Widget, Gtk.ListHeader> = new WeakMap();
const cellReleases: WeakMap<Gtk.Widget, () => void> = new WeakMap();
const factoryRecords: WeakMap<Gtk.ListItemFactory, ReadonlyMap<CellHost, CellRecord<CellHost>>> = new WeakMap();
const frame = { hasChangedCells: false };
const latestSetup: { host: CellHost | null } = { host: null };
const watchedRoots: WeakSet<Gtk.Root> = new WeakSet();
const watchedHosts: WeakSet<CellHost> = new WeakSet();

const BOUND_VALUES: CellValues<BoundValues> = {
    getValue: ({ object, section }) => ({ item: unwrap(object), section: section?.value }),
    isSameValue: (previous, next) => Object.is(previous.item, next.item) && Object.is(previous.section, next.section),
};

const nextVersion = (version: number): number => version + 1;
const isListItem = (object: GObject.Object): object is Gtk.ListItem => object instanceof Gtk.ListItem;
const isListHeader = (object: GObject.Object): object is Gtk.ListHeader => object instanceof Gtk.ListHeader;
const hasContent = (host: CellHost): host is ContentHost => !(host instanceof Gtk.ColumnViewRow);
const unwrap = (object: GObject.Object): unknown => (object instanceof ItemObjectClass ? object.value : object);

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

function commitWithinFrames(root: Gtk.Root): void {
    const watchFrames = (): void => {
        root.getFrameClock()?.connect("layout", commitChangedCells, true);
    };

    root.connect("realize", watchFrames);
    watchFrames();
}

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

function announceChange<H extends CellHost>(store: CellStore<H>): void {
    store.version += 1;
    frame.hasChangedCells = true;

    for (const listener of store.listeners) {
        listener();
    }
}

function changed<H extends CellHost>(store: CellStore<H>): void {
    afterRendering(store.announce);
}

function touch<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    record.version += 1;
    changed(store);
}

function checkOutlet<H extends CellHost>(store: CellStore<H>): void {
    if (
        process.env.NODE_ENV === "production" ||
        store.hasCheckedOutlet ||
        !store.hasCommittedHook ||
        store.records.size === 0
    ) {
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

function describeHost(host: GObject.Object): string {
    if (host instanceof Gtk.ColumnViewRow) {
        return "the rows of a column view, which it does not render. Set their props with rowProps of ColumnView.";
    }

    return host instanceof Gtk.ListHeader
        ? "section headers, which it does not render. Render them with useHeaderFactory."
        : "list items, which it does not render. Render them with useItemFactory.";
}

function warnHost<H extends CellHost>(store: CellStore<H>, host: GObject.Object): void {
    if (process.env.NODE_ENV === "production" || store.hasWarnedHost) {
        return;
    }

    store.hasWarnedHost = true;
    log.warn(`A factory from useItemFactory, useHeaderFactory or ListItemFactory was given ${describeHost(host)}`);
}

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

function leaveHost(host: ContentHost, content: CellContent): void {
    if (content.shown !== null && host.getChild() === content.shown) {
        host.setChild(null);
    }

    content.shown = null;
}

function replaceShown<H extends CellHost>(
    store: CellStore<H>,
    host: ContentHost,
    content: CellContent,
    shown: Gtk.Widget | null,
): void {
    if (content.shown !== null && didLoseFocus(host, content.shown)) {
        store.hasLostFocus = true;
        changed(store);
    }

    host.setChild(shown);
    content.shown = shown;
}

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
        replaceShown(store, host, content, shown);
    }

    content.expander?.setChild(content.widget);

    if (isNew && content.shown !== null) {
        watchShown(store, record, content, content.shown);
        takeRowFocus(store, content.shown);
    }
}

function isListFocused(cell: Gtk.Widget): boolean {
    const focus = cell.getRoot()?.getFocus() ?? null;

    return focus instanceof Gtk.ListBase && cell.isAncestor(focus) && !isWaitingForRow(focus);
}

function didLoseFocus(host: ContentHost, cell: Gtk.Widget): boolean {
    const root = cell.getRoot();

    return (
        isListFocused(cell) ||
        (host instanceof Gtk.ColumnViewCell && root !== null && getFocusPath(root).includes(cell))
    );
}

function takeRowFocus<H extends CellHost>(store: CellStore<H>, shown: Gtk.Widget): void {
    const focus = shown.getRoot()?.getFocus() ?? null;

    if (store.hasLostFocus && isListFocused(shown)) {
        focus?.grabFocus();
    } else if (
        focus?.getParent() instanceof Gtk.ListBase &&
        shown.isAncestor(focus) &&
        (store.hasLostFocus || !focus.getFocusable())
    ) {
        shown.grabFocus();
    }
}

function hasFormerFocus(view: ItemView | null, shown: Gtk.Widget): boolean {
    const focus = view?.getRoot()?.getFocus() ?? null;

    return focus !== null && (focus === shown || focus.isAncestor(shown));
}

function enterView(content: CellContent, shown: Gtk.Widget): void {
    if (shown.getRoot() !== null) {
        content.view ??= findItemView(shown);
        watchRoot(shown);
    }
}

function leaveRow<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>, content: CellContent): void {
    const { host } = record;

    store.hasLostFocus ||=
        content.shown !== null && host instanceof Gtk.ColumnViewCell && hasFormerFocus(content.view, content.shown);

    content.view = null;
    setAside(store, record);
}

function renewCell<H extends CellHost>(
    store: CellStore<H>,
    record: CellRecord<H>,
    content: CellContent,
): CellRecord<H> {
    leaveRow(store, record, content);
    const renewed = createRecord(store, record.host);
    store.records.set(record.host, renewed);

    return renewed;
}

function releaseCell<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>): void {
    const { host, content } = record;

    if (content !== null && hasContent(host)) {
        renewCell(store, record, content);
        leaveHost(host, content);
    }
}

function watchRow<H extends CellHost>(store: CellStore<H>, host: H, row: Gtk.Widget): void {
    if (watchedHosts.has(host)) {
        return;
    }

    watchedHosts.add(host);
    keepWrapper(row);

    cellReleases.set(row, () => {
        withRecord(store, host, releaseCell);
    });

    onNotify(row, "root", () => {
        const record = store.records.get(host);

        if (record === undefined || record.content === null) {
            return;
        }

        const { bound, content } = record;

        if (row.getRoot() === null && bound !== null) {
            leaveRow(store, record, content);
        } else if (content.shown !== null) {
            enterView(content, content.shown);
        }
    });
}

function watchShown<H extends CellHost>(
    store: CellStore<H>,
    record: CellRecord<H>,
    content: CellContent,
    shown: Gtk.Widget,
): void {
    const { host } = record;
    const row = shown.getParent();
    enterView(content, shown);

    if (row === null) {
        return;
    }

    if (host instanceof Gtk.ListItem) {
        cellItems.set(row, host);
    } else if (host instanceof Gtk.ListHeader) {
        cellHeaders.set(row, host);
    }

    watchRow(store, host, row);
}

function findHost<H extends ContentHost>(row: Gtk.Widget, hosts: WeakMap<Gtk.Widget, H>): H | null {
    const rowHost = hosts.get(row);

    if (rowHost !== undefined) {
        return rowHost;
    }

    for (let cell = row.getFirstChild(); cell !== null; cell = cell.getNextSibling()) {
        const host = hosts.get(cell);

        if (host !== undefined) {
            return host;
        }
    }

    return null;
}

const findRowPosition = (row: Gtk.Widget): number | null => findHost(row, cellItems)?.getPosition() ?? null;
const findSectionStart = (header: Gtk.Widget): number | null => findHost(header, cellHeaders)?.getStart() ?? null;
const findRowItem = (row: Gtk.Widget): GObject.Object | null => findHost(row, cellItems)?.getItem() ?? null;

function findRowObject(row: Gtk.Widget): GObject.Object | null {
    const item = findRowItem(row);

    return item instanceof Gtk.TreeListRow ? item.getItem() : item;
}

function releaseFocusedCell(row: Gtk.Widget, focus: Gtk.Widget): void {
    for (let widget = focus.getParent(); widget !== null; widget = widget.getParent()) {
        if (widget === row || widget.getParent() === row) {
            cellReleases.get(widget)?.();
        }
    }
}

function trackRow(row: Gtk.Widget, { hasItem, findPosition }: RowFinder): RowTracker | undefined {
    const object = findRowObject(row);

    const isRemoved = (other: Gtk.Widget): boolean => {
        const item = findRowItem(other);

        return item === null || !hasItem(item);
    };

    return object === null || isRemoved(row)
        ? undefined
        : {
              isShownBy: (other) => findRowObject(other) === object,
              isRemoved,
              releaseCell: releaseFocusedCell,
              getPosition: () => findPosition(object),
          };
}

function findCell(factory: Gtk.ListItemFactory | null, item: GObject.Object): Gtk.ListItem | null {
    const records = factory === null ? undefined : factoryRecords.get(factory);
    const host = records?.values().find(({ bound }) => (bound?.row ?? bound?.object) === item)?.host;

    return host instanceof Gtk.ListItem ? host : null;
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

const keyFor = ({ object, section }: BoundItem): GObject.Object => section ?? object;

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

function bindRecord<H extends CellHost>(store: CellStore<H>, record: CellRecord<H>, host: H, bound: BoundItem): void {
    const object = keyFor(bound);
    releaseRow(record);

    if (object !== record.keyedObject) {
        store.serial += 1;
        record.keyedObject = object;
        record.itemKey = String(store.serial);

        if (record.content !== null) {
            store.unrendered.add(record);
        }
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

function cellFor<H extends CellHost>(store: CellStore<H>, own: CellRecord<H>, bound: BoundItem): CellRecord<H> {
    const { content, keyedObject, unbound } = own;
    const object = keyFor(bound);

    if (content === null || keyedObject === object) {
        return own;
    }

    const kept = store.aside.get(object);

    if (kept !== undefined) {
        leaveRow(store, own, content);

        return kept;
    }

    const isRenewed =
        unbound !== null && (!store.shouldRecycle || (unbound.bound.row === null) !== (bound.row === null));

    return isRenewed ? renewCell(store, own, content) : own;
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

function handOverCells<H extends CellHost>(store: CellStore<H>): void {
    for (const own of store.unrendered) {
        const { bound, host } = own;
        const kept = bound === null ? undefined : store.aside.get(keyFor(bound));

        if (bound !== null && kept !== undefined && store.records.get(host) === own) {
            releaseHost(own);
            own.bound = null;
            bindRecord(store, kept, host, bound);
        }
    }
}

function isKept({ content }: CellRecord<CellHost>): boolean {
    return content !== null && content.view !== null && isInert(content.view);
}

function commitCells<H extends CellHost>(store: CellStore<H>): void {
    store.hasLostFocus = false;
    store.unrendered.clear();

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

function closeStore<H extends CellHost>(store: CellStore<H>): void {
    store.aside.clear();

    for (const stop of store.watches.values()) {
        stop();
    }

    store.watches.clear();
}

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

function shiftRecords<H extends CellHost>(
    store: CellStore<H>,
    view: ItemView,
    { position, removed, added }: ModelChange,
): Set<CellRecord<H>> {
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

    return lost;
}

function rebindRecords<H extends CellHost>(
    store: CellStore<H>,
    lost: Set<CellRecord<H>>,
    host: H,
    { model, position, added }: ModelChange,
): void {
    for (let index = position; lost.size > 0 && index <= position + added; index++) {
        const item = model.getItem(index);
        const bound = item === null ? null : toBoundItem(item, host);
        const record = bound === null ? undefined : store.aside.get(keyFor(bound));

        if (record !== undefined && lost.delete(record)) {
            record.bound = bound;
            record.position = index;
            touch(store, record);
        }
    }
}

function followItems<H extends CellHost>(store: CellStore<H>, view: ItemView, change: ModelChange): void {
    const lost = shiftRecords(store, view, change);
    const [sample] = lost;

    if (sample === undefined) {
        return;
    }

    rebindRecords(store, lost, sample.host, change);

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
    if ([...store.records.values(), ...store.aside.values()].some((record) => isBoundTo(record, objects))) {
        changed(store);
    }
}

function* boundItems<H extends CellHost>(store: CellStore<H>): Generator<BoundItem> {
    for (const { bound } of [...store.records.values(), ...store.aside.values()]) {
        if (bound !== null) {
            yield bound;
        }
    }
}

function commitOutlet<H extends CellHost>(store: CellStore<H>): void {
    store.hasCommittedOutlet = true;
}

function commitRecycling<H extends CellHost>(store: CellStore<H>, shouldRecycle: boolean): void {
    store.shouldRecycle = shouldRecycle;
}

function commitHook<H extends CellHost>(store: CellStore<H>): void {
    store.hasCommittedHook = true;
    checkOutlet(store);
}

function openOutlet<H extends CellHost>(store: CellStore<H>): () => void {
    store.outlets += 1;

    store.closeCells ??= openCells({
        getRows: () => boundItems(store),
        refreshValues: (objects) => {
            refreshValues(store, objects);
        },
    });

    return () => {
        store.outlets -= 1;

        if (store.outlets === 0) {
            store.closeCells?.();
            store.closeCells = null;
        }
    };
}

function getPosition({ host, position }: CellRecord<PositionedHost>): number {
    return position ?? host.getPosition();
}

function trackPosition<H extends PositionedHost>(store: CellStore<H>, record: CellRecord<H>): void {
    record.positionHandler ??= record.host.connect("notify::position", () => {
        touch(store, record);
    });
}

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

function createListeners(): Pick<CellStore<CellHost>, "listeners" | "subscribe"> {
    const listeners: Set<() => void> = new Set();

    return {
        listeners,
        subscribe: (listener) => {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
    };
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
                } else {
                    warnHost(store, object);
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
        unrendered: new Set(),
        watches: new Map(),
        version: 0,
        ...createListeners(),
        outlets: 0,
        closeCells: null,
        serial: 0,
        hasCheckedOutlet: false,
        hasCommittedOutlet: false,
        hasCommittedHook: false,
        hasWarnedHost: false,
        hasLostFocus: false,
        shouldRecycle: false,
        isHost,
        announce: () => {
            announceChange(store);
        },
        getSnapshot: () => store.version,
    };

    return store;
}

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

function CellExpander<H extends CellHost>({ store, record, children }: CellExpanderProps<H>): ReactNode {
    const [holder] = useState(() =>
        createHolder((expander) => {
            setExpander(store, record, expander instanceof Gtk.TreeExpander ? expander : null);
        }),
    );

    return createPortal(children, holder);
}

function getCellValue<H extends CellHost, V>({ getValue }: CellValues<V>, { bound }: CellRecord<H>): V | null {
    return bound === null ? null : getValue(bound);
}

function isSameCell<H extends CellHost, V>(previous: CellProps<H, V>, next: CellProps<H, V>): boolean {
    return (
        previous.version === next.version &&
        previous.render === next.render &&
        previous.renderExpander === next.renderExpander &&
        previous.shouldRecycle === next.shouldRecycle &&
        (previous.value === null || next.value === null
            ? previous.value === next.value
            : next.values.isSameValue(previous.value, next.value))
    );
}

function CellImpl<H extends CellHost, V>(props: CellProps<H, V>): ReactNode {
    const { store, record, value, render, renderExpander, shouldRecycle } = props;
    const { bound, content } = record;

    if (content === null) {
        return null;
    }

    const isEmpty = bound === null || value === null;
    const expander = isEmpty ? null : renderExpander?.(record, bound, value);

    return (
        <>
            {expander != null && (
                <CellExpander store={store} record={record}>
                    {expander}
                </CellExpander>
            )}
            {createPortal(
                <Suspense key={shouldRecycle ? undefined : record.itemKey}>
                    {isEmpty ? null : render(record, bound, value)}
                </Suspense>,
                content.holder,
                record.key,
            )}
        </>
    );
}

function ItemCells<H extends CellHost, V>({
    store,
    values,
    render,
    renderExpander,
    shouldRecycle,
}: ItemCellsProps<H, V>): ReactNode {
    const records = [...useCellRecords(store), ...store.aside.values().filter(isKept)];
    const version = store.getSnapshot();

    useInsertionEffect(
        () => () => {
            closeStore(store);
        },
        [store],
    );

    useInsertionEffect(() => {
        commitRecycling(store, shouldRecycle);
    }, [store, shouldRecycle]);

    useLayoutEffect(() => {
        if (store.getSnapshot() === version) {
            commitCells(store);
        }
    });

    return Array.from(records, (record) => (
        <Cell
            key={record.key}
            store={store}
            record={record}
            version={record.version}
            values={values}
            value={getCellValue(values, record)}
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
    factoryRecords.set(factory, store.records);

    return { store, factory };
}

function useCheckedOutlet<H extends CellHost>(store: CellStore<H>): void {
    useLayoutEffect(() => {
        commitHook(store);
    }, [store]);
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
 * as the `factory` of a list view, grid view, column view column or drop-down, or as the `listFactory` of a drop-down,
 * and return `cells` anywhere in the component's output: it holds only portals, so its place decides the context the
 * cells see, not where they appear. While a factory sets up cells and its `cells` element is not rendered, GTKX logs a
 * warning in development.
 *
 * The factory renders list items only. As the `rowFactory` of a `GtkColumnView` it renders nothing, and GTKX logs a
 * warning in development: set the props of a table's rows with `rowProps` of {@link ColumnView}. Render section headers
 * with {@link useHeaderFactory}.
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
    useCheckedOutlet(store);

    const cells = useMemo(
        () => (
            <ItemCells
                store={store}
                values={BOUND_VALUES}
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
    useCheckedOutlet(store);

    const headers = useMemo(
        () => (
            <ItemCells
                store={store}
                values={BOUND_VALUES}
                render={(record, bound) => render(headerArgs<T, S>(record.host, bound))}
                shouldRecycle={false}
            />
        ),
        [store, render],
    );

    return [factory, headers];
}

export {
    BOUND_VALUES,
    createCellFactory,
    createCellStore,
    findCell,
    findRowPosition,
    findSectionStart,
    getCellValue,
    getPosition,
    handOverCells,
    isListItem,
    ItemCells,
    requireItem,
    touch,
    trackExpanded,
    trackPosition,
    trackRow,
    useCellRecords,
    useHeaderFactory,
    useItemFactory,
    watchRoot,
    type BoundItem,
    type CellRecord,
    type CellRender,
    type CellStore,
    type CellStoreOptions,
    type CellValues,
};
