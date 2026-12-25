import type * as Adw from "@gtkx/gi/adw";
import type { ElementType, ReactNode, Ref, RefObject } from "react";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type * as Pango from "@gtkx/gi/pango";
import { GtkBox, GtkImage, GtkLabel } from "@gtkx/jsx/gtk";
import { useProperty } from "@gtkx/react";
import { applyWrite, useLatestRef } from "@gtkx/react/internal";
import { omit } from "@gtkx/utils";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DropDownOwnProps, ListItem, ListItemRenderer } from "../types.js";
import { ItemObjectClass } from "../list-model.js";
import { useCollectionCells, useCollectionHeaders } from "./collection-cells.js";
import { type Collection, idAt, isIdle, positionFor } from "./collection.js";
import { useControlledSync } from "./controlled-sync.js";
import { useFirstHeader } from "./first-header.js";
import { useCollectionData } from "./use-collection.js";
import { useWidgetRef } from "./use-widget-ref.js";

type SelectableWidget = Gtk.DropDown | Adw.ComboRow;

/** Label settings of the widget's own default item factory, kept by the default renderers. */
type ItemLabelProps = {
    ellipsize?: Pango.EllipsizeMode;
    maxWidthChars?: number;
    widthChars?: number;
};

type DropDownBaseProps = DropDownOwnProps<unknown, unknown> & {
    accessibleValueText?: string | null | undefined;
    onNotifySelected?: ((value: number | null, self: SelectableWidget) => void) | null | undefined;
    ref?: Ref<SelectableWidget | null> | undefined;
} & Record<string, unknown>;

type DropDownComponentProps = {
    component: ElementType;
    componentName: string;
    itemLabel?: ItemLabelProps;
};

type SelectionOptions = {
    widget: SelectableWidget | null;
    collection: Collection;
    props: DropDownBaseProps;
};

type ItemTextGetter = (item: unknown) => string;
type NotifySelectedHandler = NonNullable<DropDownBaseProps["onNotifySelected"]>;
type ApplyState = { isApplying: boolean; isReady: boolean };
type ShownSelection = { object: GObject.Object | null; text: string };

type NotifyContext = {
    options: SelectionOptions;
    known: { current: string | null };
    state: ApplyState;
    markDrift: () => void;
};

type KnownSelection = {
    known: { current: string | null };
    onSelectionChanged: ((id: string | null) => void) | null | undefined;
};

const NO_ITEM_LABEL: ItemLabelProps = {};

const DROP_DOWN_PROPS: string[] = [
    "component",
    "componentName",
    "expression",
    "itemLabel",
    "itemText",
    "items",
    "sections",
    "selectedId",
    "onSelectionChanged",
    "onNotifySelected",
    "renderItem",
    "renderListItem",
    "renderHeader",
    "ref",
];

function newApplyState(): ApplyState {
    return { isApplying: false, isReady: false };
}

const defaultRenderer =
    (itemText: ItemTextGetter, itemLabel: ItemLabelProps): ListItemRenderer<unknown> =>
    ({ item }) => (
        <GtkLabel xalign={0} {...itemLabel}>
            {itemText(item)}
        </GtkLabel>
    );

const selectionMarkedRenderer =
    (selected: number | undefined, renderLabel: ListItemRenderer<unknown>): ListItemRenderer<unknown> =>
    (args) => (
        <GtkBox>
            {renderLabel(args)}
            <GtkImage
                iconName="object-select-symbolic"
                accessibleRole={Gtk.AccessibleRole.PRESENTATION}
                opacity={args.index === selected ? 1 : 0}
            />
        </GtkBox>
    );

const toText = (value: unknown): string => {
    switch (typeof value) {
        case "string":
            return value;
        case "number":
        case "bigint":
        case "boolean":
            return String(value);
        case "symbol":
            return value.toString();
        default:
            return "";
    }
};

const getObjectText = (object: GObject.Object | null, itemText: ItemTextGetter): string =>
    object instanceof ItemObjectClass ? itemText((object.value as ListItem).value) : "";

const createExpression = (itemText: RefObject<ItemTextGetter>): Gtk.Expression =>
    Gtk.ClosureExpression.new(
        GObject.TYPE_STRING,
        (object: GObject.Object | null) => getObjectText(object, itemText.current),
        null,
    );

/**
 * AdwComboRow reads the selected item's text for its subtitle only when the selected item or the expression changes.
 * Items keep their objects when their value changes in place, so a combo row without an expression of the app's own gets
 * a new one when the selected item's text changes without a selection change.
 */
const useItemTextExpression = (
    widget: SelectableWidget | null,
    itemText: ItemTextGetter,
    hasOwnExpression: boolean,
): Gtk.Expression => {
    const shown = useRef<ShownSelection>({ object: null, text: "" });
    const latestItemText = useLatestRef(itemText);
    const [expression] = useState(() => createExpression(latestItemText));

    useLayoutEffect(() => {
        if (widget === null || widget instanceof Gtk.DropDown) {
            return;
        }

        const object = widget.getSelectedItem();
        const text = getObjectText(object, itemText);
        const isRenamed = object !== null && object === shown.current.object && text !== shown.current.text;
        shown.current = { object, text };

        if (isRenamed && !hasOwnExpression) {
            applyWrite("expression", () => {
                widget.setExpression(createExpression(latestItemText));
            });
        }
    });

    return expression;
};

const getSelectedText = (widget: SelectableWidget): string | null => {
    const object = widget.getSelectedItem();
    const value = new GObject.Value();

    return object !== null && widget.getExpression()?.evaluate(object, value) === true ? value.getString() : null;
};

/**
 * Keeps the accessible value text at `valueText`, or without one at the text of the selected item. GtkDropDown reads
 * the item's text only when the selected position changes, and both widgets write it over the text the app gave.
 */
const useAccessibleValueText = (widget: SelectableWidget | null, valueText: string | null | undefined): void => {
    useLayoutEffect(() => {
        if (widget === null) {
            return;
        }

        const text = valueText ?? getSelectedText(widget);

        if (text !== null) {
            widget.updateProperty([Gtk.AccessibleProperty.VALUE_TEXT], [text]);
        }
    });
};

/**
 * Gives a drop-down its factories again after its expression changes.
 *
 * TODO: GTK 4.22 replaces the factories of a drop-down with its default one whenever the expression changes. Remove
 * once a GTK release keeps them and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2396
 */
const useKeptFactories = (
    widget: SelectableWidget | null,
    expression: unknown,
    factory: Gtk.ListItemFactory,
    listFactory: Gtk.ListItemFactory | null,
): void => {
    useLayoutEffect(() => {
        if (widget instanceof Gtk.DropDown) {
            widget.setFactory(factory);
            widget.setListFactory(listFactory);
        }
    }, [widget, expression, factory, listFactory]);
};

const resolvePosition = (widget: SelectableWidget, collection: Collection, selectedId: string | undefined): number => {
    if (selectedId === undefined) {
        return widget.getSelected();
    }

    const requested = positionFor(collection.state, selectedId);

    return requested >= 0 ? requested : widget.getSelected();
};

const updateKnownSelection = (
    tracker: KnownSelection,
    effectiveId: string | null,
    selectedId: string | undefined,
): void => {
    const { known, onSelectionChanged } = tracker;
    const expectedId = selectedId ?? known.current;
    const isNew = effectiveId !== known.current;
    known.current = effectiveId;

    if (expectedId !== null && effectiveId !== expectedId && isNew) {
        onSelectionChanged?.(effectiveId);
    }
};

const reportKnownSelection = (tracker: KnownSelection, id: string | null): void => {
    const { known, onSelectionChanged } = tracker;

    if (id === known.current) {
        return;
    }

    known.current = id;
    onSelectionChanged?.(id);
};

const hasSelectionDrifted = (
    widget: SelectableWidget,
    collection: Collection,
    selectedId: string | undefined,
): boolean => {
    if (selectedId === undefined) {
        return false;
    }

    const requested = positionFor(collection.state, selectedId);

    return requested >= 0 && widget.getSelected() !== requested;
};

const applySelectedPosition = (widget: SelectableWidget, position: number, state: ApplyState): void => {
    state.isApplying = true;

    try {
        widget.selected = position;
    } finally {
        state.isApplying = false;
    }
};

const dispatchSelectedNotify = (context: NotifyContext, value: number | null, self: SelectableWidget): void => {
    const { options, known, state, markDrift } = context;

    if (state.isApplying) {
        return;
    }

    options.props.onNotifySelected?.(value, self);

    if (!state.isReady || !isIdle(options.collection.state)) {
        return;
    }

    reportKnownSelection(
        { known, onSelectionChanged: options.props.onSelectionChanged },
        idAt(options.collection.state, self.getSelected()),
    );

    if (hasSelectionDrifted(self, options.collection, options.props.selectedId)) {
        markDrift();
    }
};

const useDropDownSelection = (options: SelectionOptions): NotifySelectedHandler => {
    const { widget, collection } = options;
    const { selectedId } = options.props;
    const known = useRef<string | null>(null);
    const lastRequestedId = useRef<string | undefined>(undefined);
    const applyState = useRef<ApplyState>(newApplyState());

    const syncKnownSelection = (position: number, requestedId: string | undefined): void => {
        const effectiveId = idAt(collection.state, position);
        const { onSelectionChanged } = options.props;

        if (requestedId !== undefined && requestedId !== lastRequestedId.current && effectiveId !== null) {
            known.current = requestedId;
        }

        lastRequestedId.current = requestedId;
        updateKnownSelection({ known, onSelectionChanged }, effectiveId, requestedId);
        applyState.current.isReady = true;
    };

    const { markDrift } = useControlledSync({
        value: selectedId,
        source: collection,
        target: widget,
        apply: (value) => {
            if (widget === null) {
                return;
            }

            const position = resolvePosition(widget, collection, value);
            applySelectedPosition(widget, position, applyState.current);
            syncKnownSelection(position, value);
        },
    });

    return (value, self) => {
        dispatchSelectedNotify({ options, known, state: applyState.current, markDrift }, value, self);
    };
};

function DropDownBase(props: DropDownBaseProps & DropDownComponentProps): ReactNode {
    const { component: Component, componentName, itemLabel = NO_ITEM_LABEL, items, sections, ref } = props;
    const { renderItem, renderListItem, renderHeader } = props;
    const itemText = props.itemText ?? toText;
    const rest = omit(props, DROP_DOWN_PROPS);
    const [widget, refCallback, widgetRef] = useWidgetRef<SelectableWidget>(ref);
    useFirstHeader(widgetRef, props);
    const collection = useCollectionData({ componentName, items, sections, isFlat: true });
    const handleNotifySelected = useDropDownSelection({ widget, collection, props });
    const selected = useProperty(widget, "selected");
    const textExpression = useItemTextExpression(widget, itemText, props.expression !== undefined);
    const { expression = textExpression } = props;
    const renderLabel = useMemo(() => defaultRenderer(itemText, itemLabel), [itemText, itemLabel]);
    const renderFace = renderItem ?? renderLabel;
    const renderPopup = useMemo(
        () => renderListItem ?? (renderItem == null ? selectionMarkedRenderer(selected, renderLabel) : null),
        [renderListItem, renderItem, selected, renderLabel],
    );
    const cells = { state: collection.state, hasExpander: false, width: -1, height: -1, isFiltered: true };
    const [factory, faceCells] = useCollectionCells({ ...cells, render: renderFace });
    const [popupFactory, listCells] = useCollectionCells({ ...cells, render: renderPopup ?? renderFace });
    const listFactory = renderPopup === null ? null : popupFactory;
    const [headerFactory, headers] = useCollectionHeaders({ render: renderHeader, width: -1, height: -1 });
    useKeptFactories(widget, expression, factory, listFactory);
    useAccessibleValueText(widget, props.accessibleValueText);

    return (
        <>
            <Component
                ref={refCallback}
                expression={expression}
                model={collection.state.model}
                factory={factory}
                listFactory={listFactory}
                headerFactory={renderHeader == null ? null : headerFactory}
                {...rest}
                onNotifySelected={handleNotifySelected}
            />
            {faceCells}
            {renderPopup !== null && listCells}
            {headers}
        </>
    );
}

export { DropDownBase, type DropDownBaseProps };
