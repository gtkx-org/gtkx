import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { GtkListView, GtkSignalListItemFactory } from "@gtkx/jsx/gtk";
import { omit } from "@gtkx/utils";
import type { ListViewProps } from "./types.js";
import { ItemPortals, useItemCells, useSectionHeader } from "./internal/cells.js";
import { showFirstHeader } from "./internal/first-header.js";
import { useCollection } from "./internal/use-collection.js";
import { useWidgetRef } from "./internal/use-widget-ref.js";

const LIST_VIEW_PROPS = [
    "items",
    "sections",
    "isFlat",
    "renderItem",
    "renderHeader",
    "rowProps",
    "selectedIds",
    "onSelectionChanged",
    "selectionMode",
    "expandedIds",
    "onExpandedChange",
    "expanderDescriptions",
    "estimatedItemHeight",
    "estimatedItemWidth",
    "ref",
] as const satisfies (keyof ListViewProps)[];

/** Call signature of {@link ListView}, generic in the item value, section value and item id types. */
type ListViewComponent = <T = unknown, S = unknown, I extends string = string>(
    props: ListViewProps<T, S, I>,
) => ReactNode;

/**
 * Renders a Gtk.ListView from declarative items or sections, with per-row rendering,
 * controlled selection, and controlled tree expansion.
 */
const ListView: ListViewComponent = ListViewImpl as ListViewComponent;

function ListViewImpl(props: ListViewProps): ReactNode {
    const { renderItem, renderHeader, rowProps, expandedIds, expanderDescriptions, ref } = props;
    const { estimatedItemHeight, estimatedItemWidth } = props;
    const rest = omit(props, LIST_VIEW_PROPS);
    const size = { width: estimatedItemWidth ?? -1, height: estimatedItemHeight ?? -1 };
    const [, refCallback, viewRef] = useWidgetRef<Gtk.ListView>(ref);
    const { collection, selection } = useCollection({
        ...props,
        onSectionsFilled: () => showFirstHeader(viewRef.current),
    });
    const itemCells = useItemCells(size);
    const header = useSectionHeader(renderHeader, collection, size);

    return (
        <>
            <GtkListView
                ref={refCallback}
                model={selection}
                factory={<GtkSignalListItemFactory {...itemCells.handlers} />}
                {...header.factoryProps}
                {...rest}
            />
            <ItemPortals
                registry={itemCells}
                render={renderItem}
                rowProps={rowProps}
                collection={collection}
                expandedIds={expandedIds}
                expanderDescriptions={expanderDescriptions}
            />
            {header.portals}
        </>
    );
}

export { ListView };
