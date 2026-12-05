import type * as GObject from "@gtkx/gi/gobject";
import type { ReactElement, ReactNode, RefObject } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkSignalListItemFactory, GtkTreeExpander } from "@gtkx/jsx/gtk";
import { createPortal, useProperty } from "@gtkx/react";
import { useLatestRef } from "@gtkx/react/internal";
import { createLogger, type Logger } from "@gtkx/utils";
import { createRef, Fragment, memo, Suspense, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type {
    ExpanderDescriptions,
    ListItem,
    ListItemRenderArgs,
    ListItemRenderer,
    ListRowProps,
    ListRowPropsResolver,
    ListSectionRenderer,
} from "../types.js";
import type { Collection } from "./collection.js";
import { type LazyLevelStore, levelStoreFor, slotRefFor } from "./collection-model.js";
import { joinParts } from "./keys.js";

type CellSize = {
    width: number;
    height: number;
};

type FactoryHost = GObject.Object & {
    getItem: () => GObject.Object | null;
};

type CellHost = FactoryHost & {
    getChild: () => Gtk.Widget | null;
    setChild: (child: Gtk.Widget | null) => void;
};

type CellEntry<H extends FactoryHost> = {
    key: string;
    host: H;
    identity: RefObject<ItemIdentity | null>;
};

type FactoryHandlers = {
    onSetup: (host: GObject.Object) => void;
    onBind: (host: GObject.Object) => void;
    onTeardown: (host: GObject.Object) => void;
};

type CellRegistry<H extends FactoryHost> = {
    handlers: FactoryHandlers;
    setSize: (size: CellSize) => void;
    subscribe: (onChange: () => void) => () => void;
    getEntries: () => CellEntry<H>[];
};

type HostGuard<H extends FactoryHost> = (value: GObject.Object) => value is H;

type CellRegistryOptions<H extends FactoryHost> = {
    isHost: HostGuard<H>;
    prepare?: ((host: H, size: CellSize) => void) | undefined;
};

type CellRegistryState<H extends FactoryHost> = CellRegistryOptions<H> & {
    size: CellSize;
    entries: Map<H, CellEntry<H>>;
    snapshot: CellEntry<H>[] | null;
    listeners: Set<() => void>;
    serial: number;
};

type ResolvedRowProps = {
    accessibleLabel: string | null;
    accessibleDescription: string | null;
    isActivatable: boolean;
    isFocusable: boolean;
    isSelectable: boolean;
};

type ItemSlotOptions = {
    item: GObject.Object | null;
    position: number | undefined;
    row: Gtk.TreeListRow | null;
    collection: Collection;
    expandedIds: string[] | null | undefined;
};

type PositionedHost = Gtk.ListItem | Gtk.ColumnViewRow;

type ItemSlot = {
    itemKey: string;
    item: ListItem;
    position: number | undefined;
    row: Gtk.TreeListRow | null;
    args: ListItemRenderArgs<unknown>;
};

type CollectionState = {
    collection: Collection;
    expandedIds: string[] | null | undefined;
};

type ItemIdentity = {
    itemKey: string;
    item: ListItem | undefined;
    position: number;
    index: number;
    isExpanded: boolean;
};

type ItemCellProps = {
    entry: CellEntry<Gtk.ListItem>;
    render: ListItemRenderer<never>;
    rowProps: ListRowPropsResolver<never> | null | undefined;
    state: RefObject<CollectionState>;
    hasExpander: boolean;
    expanderDescriptions: ExpanderDescriptions | null | undefined;
} & ItemIdentity;

type ItemPortalsProps = {
    registry: CellRegistry<Gtk.ListItem>;
    render: ListItemRenderer<never>;
    rowProps?: ListRowPropsResolver<never> | null | undefined;
    collection: Collection;
    hasExpander?: boolean | undefined;
    expandedIds?: string[] | null | undefined;
    expanderDescriptions?: ExpanderDescriptions | null | undefined;
};

type PendingList<H extends FactoryHost> = {
    entries: CellEntry<H>[];
    isPending: boolean;
};

type ItemCellListProps = Omit<ItemPortalsProps, "registry"> & PendingList<Gtk.ListItem>;

type ItemRowListProps = Omit<RowPortalsProps, "registry"> & PendingList<Gtk.ColumnViewRow>;

type ItemRowProps = {
    entry: CellEntry<Gtk.ColumnViewRow>;
    rowProps: ListRowPropsResolver<never>;
    state: RefObject<CollectionState>;
} & ItemIdentity;

type RowPortalsProps = {
    registry: CellRegistry<Gtk.ColumnViewRow>;
    rowProps: ListRowPropsResolver<never>;
    collection: Collection;
    expandedIds: string[] | null | undefined;
};

type HeaderCellProps = {
    entry: CellEntry<Gtk.ListHeader>;
    render: ListSectionRenderer<never>;
    version: number;
};

type HeaderPortalsProps = {
    registry: CellRegistry<Gtk.ListHeader>;
    render: ListSectionRenderer<never>;
    collection: Collection;
};

type NativeItemKeyStore = {
    keyFor: (item: GObject.Object) => string;
};

type NativeItemCellProps<T extends GObject.Object> = {
    entry: CellEntry<Gtk.ListItem>;
    render: ListItemRenderer<T>;
    rowProps: ListRowPropsResolver<T> | null | undefined;
    keys: NativeItemKeyStore;
    size: CellSize;
};

type NativeItemPortalsProps<T extends GObject.Object> = {
    registry: CellRegistry<Gtk.ListItem>;
    render: ListItemRenderer<T>;
    rowProps: ListRowPropsResolver<T> | null | undefined;
    size: CellSize;
};

type SectionHeaderSlot = {
    factoryProps: { headerFactory?: ReactElement };
    portals: ReactNode;
};

type RowSlot = {
    factoryProps: { rowFactory?: ReactElement };
    portals: ReactNode;
};

const ItemCell = memo(ItemCellImpl, isSameItemCell);
const ItemRow = memo(ItemRowImpl, isSameItemRow);
const HeaderCell = memo(HeaderCellImpl);
const ItemCellList = memo(ItemCellListImpl, isWaitingForSync);
const ItemRowList = memo(ItemRowListImpl, isWaitingForSync);
const CELL_OPTIONS: CellRegistryOptions<Gtk.ListItem> = { isHost: isListItem, prepare: prepareCell };
const HEADER_OPTIONS: CellRegistryOptions<Gtk.ListHeader> = { isHost: isListHeader, prepare: prepareCell };
const ROW_OPTIONS: CellRegistryOptions<Gtk.ColumnViewRow> = { isHost: isColumnViewRow };
const NO_SIZE: CellSize = { width: -1, height: -1 };
const NO_ROW_PROPS: ListRowProps = {};
const DEFAULT_ROW_PROPS = resolveRowProps(NO_ROW_PROPS);
const placeholders: WeakSet<Gtk.Widget> = new WeakSet();
const log: Logger = createLogger("components");
const deprecation = { hasWarned: false };

const placeholder = (size: CellSize): Gtk.Widget => {
    const widget = new Gtk.Box({ widthRequest: size.width, heightRequest: size.height });
    placeholders.add(widget);

    return widget;
};

function isListItem(value: GObject.Object): value is Gtk.ListItem {
    return value instanceof Gtk.ListItem;
}

function isListHeader(value: GObject.Object): value is Gtk.ListHeader {
    return value instanceof Gtk.ListHeader;
}

function isColumnViewRow(value: GObject.Object): value is Gtk.ColumnViewRow {
    return value instanceof Gtk.ColumnViewRow;
}

function prepareCell(host: CellHost, size: CellSize): void {
    const child = host.getChild();

    if (child === null) {
        host.setChild(placeholder(size));
    } else if (placeholders.has(child)) {
        child.setSizeRequest(size.width, size.height);
    }
}

function warnEstimatedSize(size: CellSize): void {
    if (process.env.NODE_ENV === "production" || deprecation.hasWarned || (size.width === -1 && size.height === -1)) {
        return;
    }

    deprecation.hasWarned = true;
    log.warn(
        "estimatedItemHeight and estimatedItemWidth are deprecated and will be removed in GTKX 3. Remove them; a " +
            "cell that needs a minimum size can render a widget with heightRequest or widthRequest.",
    );
}

function notifyRegistry<H extends FactoryHost>(state: CellRegistryState<H>): void {
    state.snapshot = null;

    for (const listener of state.listeners) {
        listener();
    }
}

function createEntry<H extends FactoryHost>(state: CellRegistryState<H>, host: H): CellEntry<H> {
    state.serial += 1;

    return { key: `gtkx-cell-${String(state.serial)}`, host, identity: createRef<ItemIdentity>() };
}

function setupHost<H extends FactoryHost>(state: CellRegistryState<H>, host: H): void {
    state.prepare?.(host, state.size);
    state.entries.set(host, createEntry(state, host));
    notifyRegistry(state);
}

function teardownHost<H extends FactoryHost>(state: CellRegistryState<H>, host: H): void {
    if (state.entries.delete(host)) {
        notifyRegistry(state);
    }
}

function bindHost<H extends FactoryHost>(state: CellRegistryState<H>, host: H): void {
    state.prepare?.(host, state.size);
}

function subscribeRegistry<H extends FactoryHost>(state: CellRegistryState<H>, onChange: () => void): () => void {
    state.listeners.add(onChange);

    return () => {
        state.listeners.delete(onChange);
    };
}

function getRegistryEntries<H extends FactoryHost>(state: CellRegistryState<H>): CellEntry<H>[] {
    state.snapshot ??= state.entries.values().toArray();

    return state.snapshot;
}

function guarded<H extends FactoryHost>(isHost: HostGuard<H>, run: (host: H) => void): (host: GObject.Object) => void {
    return (host) => {
        if (isHost(host)) {
            run(host);
        }
    };
}

function createHandlers<H extends FactoryHost>(state: CellRegistryState<H>): FactoryHandlers {
    const { isHost } = state;

    return {
        onSetup: guarded(isHost, (host) => {
            setupHost(state, host);
        }),
        onBind: guarded(isHost, (host) => {
            bindHost(state, host);
        }),
        onTeardown: guarded(isHost, (host) => {
            teardownHost(state, host);
        }),
    };
}

function createCellRegistry<H extends FactoryHost>(options: CellRegistryOptions<H>, size: CellSize): CellRegistry<H> {
    const state: CellRegistryState<H> = {
        ...options,
        size,
        entries: new Map(),
        snapshot: null,
        listeners: new Set(),
        serial: 0,
    };

    return {
        handlers: createHandlers(state),
        setSize: (next) => {
            if (state.size.width === next.width && state.size.height === next.height) {
                return;
            }

            state.size = next;

            for (const host of state.entries.keys()) {
                state.prepare?.(host, next);
            }
        },
        subscribe: (onChange) => subscribeRegistry(state, onChange),
        getEntries: () => getRegistryEntries(state),
    };
}

function useCellRegistry<H extends FactoryHost>(options: CellRegistryOptions<H>, size: CellSize): CellRegistry<H> {
    const [registry] = useState(() => createCellRegistry(options, size));

    useLayoutEffect(() => {
        warnEstimatedSize(size);
        registry.setSize(size);
    });

    return registry;
}

function useItemCells(size: CellSize): CellRegistry<Gtk.ListItem> {
    return useCellRegistry(CELL_OPTIONS, size);
}

function useHeaderCells(size: CellSize): CellRegistry<Gtk.ListHeader> {
    return useCellRegistry(HEADER_OPTIONS, size);
}

function isRowWanted(options: ItemSlotOptions, item: ListItem): boolean {
    return options.expandedIds?.includes(item.id) ?? false;
}

function collectionIndex(collection: Collection, item: ListItem, position: number | undefined): number {
    if (position === undefined) {
        return 0;
    }

    if (collection.idAt(position) === item.id) {
        return position;
    }

    const index = collection.positionFor(item.id);

    return index === -1 ? position : index;
}

function itemArgs(
    item: ListItem,
    index: number,
    row: Gtk.TreeListRow | null,
    isExpanded: boolean,
): ListItemRenderArgs<unknown> {
    const args: ListItemRenderArgs<unknown> = { item: item.value, index };

    if (row === null) {
        return args;
    }

    args.depth = row.getDepth();

    if (row.isExpandable()) {
        args.isExpanded = isExpanded;
    }

    return args;
}

function slotFor(options: ItemSlotOptions): ItemSlot | null {
    const ref = slotRefFor(options.item);

    if (ref === null) {
        return null;
    }

    const item = options.collection.itemAt(ref);

    if (item === undefined) {
        return null;
    }

    return {
        itemKey: ref.key,
        item,
        position: options.position,
        row: options.row,
        args: itemArgs(
            item,
            collectionIndex(options.collection, item, options.position),
            options.row,
            isRowWanted(options, item),
        ),
    };
}

function useItemSlot(
    entry: CellEntry<PositionedHost>,
    state: RefObject<CollectionState>,
    identity: ItemIdentity,
): ItemSlot | null {
    const position = useProperty(entry.host, "position");
    const item = useProperty(entry.host, "item") ?? null;
    const row = item instanceof Gtk.TreeListRow ? item : null;
    const { collection, expandedIds } = state.current;

    if (position === identity.position) {
        return identity.item === undefined
            ? null
            : {
                  itemKey: identity.itemKey,
                  item: identity.item,
                  position,
                  row,
                  args: itemArgs(identity.item, identity.index, row, identity.isExpanded),
              };
    }

    return slotFor({ item, position, row, collection, expandedIds });
}

function itemIdentity(
    entry: CellEntry<PositionedHost>,
    collection: Collection,
    expandedIds: string[] | null | undefined,
): ItemIdentity {
    const ref = slotRefFor(entry.host.getItem());
    const item = ref === null ? undefined : collection.itemAt(ref);
    const position = entry.host.getPosition();

    return {
        itemKey: ref === null || item === undefined ? "" : ref.key,
        item,
        position,
        index: item === undefined ? 0 : collectionIndex(collection, item, position),
        isExpanded: item !== undefined && (expandedIds?.includes(item.id) ?? false),
    };
}

function isSameItemIdentity(previous: ItemIdentity, next: ItemIdentity): boolean {
    return (
        previous.item === next.item &&
        previous.itemKey === next.itemKey &&
        previous.position === next.position &&
        previous.index === next.index &&
        previous.isExpanded === next.isExpanded
    );
}

function isSameItemCell(previous: ItemCellProps, next: ItemCellProps): boolean {
    const identity = previous.entry.identity.current ?? previous;

    return (
        previous.entry === next.entry &&
        previous.render === next.render &&
        previous.rowProps === next.rowProps &&
        previous.hasExpander === next.hasExpander &&
        previous.expanderDescriptions === next.expanderDescriptions &&
        isSameItemIdentity(identity, next)
    );
}

function isWaitingForSync<H extends FactoryHost>(_previous: PendingList<H>, next: PendingList<H>): boolean {
    return next.isPending;
}

function isSameItemRow(previous: ItemRowProps, next: ItemRowProps): boolean {
    const identity = previous.entry.identity.current ?? previous;

    return previous.entry === next.entry && previous.rowProps === next.rowProps && isSameItemIdentity(identity, next);
}

function createNativeItemKeyStore(): NativeItemKeyStore {
    const keys: WeakMap<GObject.Object, string> = new WeakMap();
    let serial = 0;

    return {
        keyFor: (item) => {
            const current = keys.get(item);

            if (current !== undefined) {
                return current;
            }

            serial += 1;
            const key = `gtkx-native-item-${String(serial)}`;
            keys.set(item, key);

            return key;
        },
    };
}

function renderedIdentity(entry: CellEntry<PositionedHost>, slot: ItemSlot | null): ItemIdentity {
    return {
        itemKey: slot?.itemKey ?? "",
        item: slot?.item,
        position: slot?.position ?? entry.host.getPosition(),
        index: slot?.args.index ?? 0,
        isExpanded: slot?.args.isExpanded ?? false,
    };
}

function useRememberIdentity(entry: CellEntry<PositionedHost>, slot: ItemSlot | null): void {
    const identityRef = entry.identity;
    useLayoutEffect(() => {
        identityRef.current = renderedIdentity(entry, slot);
    });
}

function expanderDescriptionFor(
    slot: ItemSlot,
    descriptions: ExpanderDescriptions | null | undefined,
): string | undefined {
    const { isExpanded } = slot.args;

    if (isExpanded === undefined || descriptions == null) {
        return undefined;
    }

    return isExpanded ? descriptions.collapse : descriptions.expand;
}

function wrapExpander(
    slot: ItemSlot,
    content: ReactNode,
    descriptions: ExpanderDescriptions | null | undefined,
): ReactNode {
    const { item, row } = slot;

    const expander: ReactNode =
        row === null ? (
            content
        ) : (
            <GtkTreeExpander
                listRow={row}
                hideExpander={item.shouldHideExpander ?? false}
                indentForDepth={item.shouldIndentForDepth ?? true}
                indentForIcon={item.shouldIndentForIcon ?? true}
                accessibleDescription={expanderDescriptionFor(slot, descriptions)}
            >
                {content}
            </GtkTreeExpander>
        );

    return expander;
}

function itemBody(
    slot: ItemSlot | null,
    render: ListItemRenderer<never>,
    hasExpander: boolean,
    descriptions: ExpanderDescriptions | null | undefined,
): ReactNode {
    if (slot === null) {
        return null;
    }

    const renderItem = render as ListItemRenderer<unknown>;
    const content = renderItem(slot.args);

    return <Fragment key={slot.itemKey}>{hasExpander ? wrapExpander(slot, content, descriptions) : content}</Fragment>;
}

function rowText(value: string | undefined): string | null {
    return value ?? null;
}

function rowFlag(value: boolean | undefined): boolean {
    return value ?? true;
}

function resolveRowProps(props: ListRowProps): ResolvedRowProps {
    return {
        accessibleLabel: rowText(props.accessibleLabel),
        accessibleDescription: rowText(props.accessibleDescription),
        isActivatable: rowFlag(props.isActivatable),
        isFocusable: rowFlag(props.isFocusable),
        isSelectable: rowFlag(props.isSelectable),
    };
}

function rowPropsFor(slot: ItemSlot | null, rowProps: ListRowPropsResolver<never>): ResolvedRowProps {
    const resolve = rowProps as ListRowPropsResolver<unknown>;

    return resolveRowProps(slot === null ? NO_ROW_PROPS : resolve(slot.args));
}

function applyRowProps(host: PositionedHost, props: ResolvedRowProps, previous: ResolvedRowProps | null): void {
    if (previous?.accessibleLabel !== props.accessibleLabel) {
        host.accessibleLabel = props.accessibleLabel;
    }

    if (previous?.accessibleDescription !== props.accessibleDescription) {
        host.accessibleDescription = props.accessibleDescription;
    }

    if (previous?.isActivatable !== props.isActivatable) {
        host.setActivatable(props.isActivatable);
    }

    if (previous?.isFocusable !== props.isFocusable) {
        host.setFocusable(props.isFocusable);
    }

    if (previous?.isSelectable !== props.isSelectable) {
        host.setSelectable(props.isSelectable);
    }
}

function useAppliedRowProps(host: PositionedHost, props: ResolvedRowProps | null): void {
    const previous = useRef<ResolvedRowProps | null>(null);

    useLayoutEffect(() => {
        if (props === null && previous.current === null) {
            return;
        }

        const next = props ?? DEFAULT_ROW_PROPS;
        applyRowProps(host, next, previous.current);
        previous.current = props === null ? null : next;
    }, [host, props]);
}

/**
 * Portals a cell's content into the list item or header that holds it, inside a `Suspense` boundary of its own. GTK
 * tears down the cells of a list view it hides, so content that suspended to a boundary above the list would be set
 * up and suspend again each time that boundary revealed the list.
 */
function cellPortal(body: ReactNode, entry: CellEntry<FactoryHost>): ReactNode {
    return createPortal(<Suspense>{body}</Suspense>, entry.host, entry.key);
}

function ItemCellImpl({
    entry,
    render,
    rowProps,
    state,
    hasExpander,
    expanderDescriptions,
    ...identity
}: ItemCellProps): ReactNode {
    const slot = useItemSlot(entry, state, identity);
    useRememberIdentity(entry, slot);
    useAppliedRowProps(entry.host, rowProps == null ? null : rowPropsFor(slot, rowProps));
    const body = itemBody(slot, render, hasExpander, expanderDescriptions);

    return cellPortal(body, entry);
}

function ItemRowImpl({ entry, rowProps, state, ...identity }: ItemRowProps): ReactNode {
    const slot = useItemSlot(entry, state, identity);
    useRememberIdentity(entry, slot);
    useAppliedRowProps(entry.host, rowPropsFor(slot, rowProps));

    return null;
}

function HeaderCellImpl({ entry, render }: HeaderCellProps): ReactNode {
    const item = useProperty(entry.host, "item") ?? null;

    return cellPortal(headerBody(levelStoreFor(item), render), entry);
}

function NativeItemCell<T extends GObject.Object>({
    entry,
    render,
    rowProps,
    keys,
    size,
}: NativeItemCellProps<T>): ReactNode {
    const position = useProperty(entry.host, "position");
    const item = useProperty(entry.host, "item") ?? null;
    const args = item !== null && position !== undefined ? { item: item as T, index: position } : null;
    useAppliedRowProps(
        entry.host,
        rowProps == null ? null : resolveRowProps(args === null ? NO_ROW_PROPS : rowProps(args)),
    );
    let body: ReactNode = null;

    if (item !== null && args !== null) {
        const content = render(args);
        const child =
            content == null || typeof content === "boolean" ? (
                <GtkBox widthRequest={size.width} heightRequest={size.height} />
            ) : (
                content
            );
        body = <Fragment key={keys.keyFor(item)}>{child}</Fragment>;
    }

    return cellPortal(body, entry);
}

function headerBody(store: LazyLevelStore | null, render: ListSectionRenderer<never>): ReactNode {
    const section = store?.level.section;

    if (store === null || section === undefined) {
        return null;
    }

    const renderHeader = render as ListSectionRenderer<unknown>;
    const key = joinParts([store.key, section.id]);

    return <Fragment key={key}>{renderHeader({ section: section.value })}</Fragment>;
}

function usePortalEntries<H extends FactoryHost>(registry: CellRegistry<H>): CellEntry<H>[] {
    return useSyncExternalStore(registry.subscribe, registry.getEntries);
}

function useCollectionVersion(collection: Collection): number {
    return useSyncExternalStore(collection.subscribe, collection.getVersion);
}

function ItemCellListImpl({
    entries,
    render,
    rowProps,
    collection,
    hasExpander,
    expandedIds,
    expanderDescriptions,
}: ItemCellListProps): ReactNode {
    const state = useLatestRef({ collection, expandedIds });

    return entries.map((entry) => (
        <ItemCell
            key={entry.key}
            entry={entry}
            render={render}
            rowProps={rowProps}
            state={state}
            hasExpander={hasExpander ?? true}
            expanderDescriptions={expanderDescriptions}
            {...itemIdentity(entry, collection, expandedIds)}
        />
    ));
}

const ItemPortals = ({ registry, ...props }: ItemPortalsProps): ReactNode => {
    const entries = usePortalEntries(registry);
    useCollectionVersion(props.collection);

    return <ItemCellList {...props} entries={entries} isPending={props.collection.isPending()} />;
};

function ItemRowListImpl({ entries, rowProps, collection, expandedIds }: ItemRowListProps): ReactNode {
    const state = useLatestRef({ collection, expandedIds });

    return entries.map((entry) => (
        <ItemRow
            key={entry.key}
            entry={entry}
            rowProps={rowProps}
            state={state}
            {...itemIdentity(entry, collection, expandedIds)}
        />
    ));
}

const RowPortals = ({ registry, ...props }: RowPortalsProps): ReactNode => {
    const entries = usePortalEntries(registry);
    useCollectionVersion(props.collection);

    return <ItemRowList {...props} entries={entries} isPending={props.collection.isPending()} />;
};

const HeaderPortals = ({ registry, render, collection }: HeaderPortalsProps): ReactNode => {
    const entries = usePortalEntries(registry);
    const version = useCollectionVersion(collection);

    return entries.map((entry) => <HeaderCell key={entry.key} entry={entry} render={render} version={version} />);
};

function NativeItemPortals<T extends GObject.Object>({
    registry,
    render,
    rowProps,
    size,
}: NativeItemPortalsProps<T>): ReactNode {
    const entries = usePortalEntries(registry);
    const [keys] = useState(createNativeItemKeyStore);

    return entries.map((entry) => (
        <NativeItemCell key={entry.key} entry={entry} render={render} rowProps={rowProps} keys={keys} size={size} />
    ));
}

const useSectionHeader = (
    render: ListSectionRenderer<never> | null | undefined,
    collection: Collection,
    size: CellSize,
): SectionHeaderSlot => {
    const registry = useHeaderCells(size);

    if (render == null) {
        return { factoryProps: {}, portals: null };
    }

    return {
        factoryProps: { headerFactory: <GtkSignalListItemFactory {...registry.handlers} /> },
        portals: <HeaderPortals registry={registry} render={render} collection={collection} />,
    };
};

const useRowProps = (
    rowProps: ListRowPropsResolver<never> | null | undefined,
    collection: Collection,
    expandedIds: string[] | null | undefined,
): RowSlot => {
    const registry = useCellRegistry(ROW_OPTIONS, NO_SIZE);

    if (rowProps == null) {
        return { factoryProps: {}, portals: null };
    }

    return {
        factoryProps: { rowFactory: <GtkSignalListItemFactory {...registry.handlers} /> },
        portals: (
            <RowPortals registry={registry} rowProps={rowProps} collection={collection} expandedIds={expandedIds} />
        ),
    };
};

export { useItemCells, useRowProps, useSectionHeader, ItemPortals, NativeItemPortals, type CellSize };
