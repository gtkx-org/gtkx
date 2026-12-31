import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { GtkListView } from "@gtkx/jsx/gtk";
import { omit } from "@gtkx/utils";
import type { ListViewProps } from "./types.js";
import { useCollectionCells, useCollectionHeaders } from "./internal/collection-cells.js";
import { useFirstHeader } from "./internal/first-header.js";
import { RowMenu } from "./internal/row-menu.js";
import { useCollection } from "./internal/use-collection.js";
import { useWidgetRef } from "./internal/use-widget-ref.js";
import { ViewabilityReporters } from "./internal/viewable-items.js";
import { useStickyEdge } from "./use-stick-to-end.js";

/** Call signature of {@link ListView}, generic in the item value, section value and item id types. */
type ListViewComponent = <T = unknown, S = unknown, I extends string = string>(
    props: ListViewProps<T, S, I>,
) => ReactNode;

const LIST_VIEW_PROPS = [
    "items",
    "sections",
    "isFlat",
    "renderItem",
    "renderHeader",
    "rowProps",
    "selectedIds",
    "defaultSelectedIds",
    "onSelectionChanged",
    "selectionMode",
    "expandedIds",
    "defaultExpandedIds",
    "onExpandedChange",
    "expanderDescriptions",
    "shouldRecycle",
    "shouldStickToEnd",
    "shouldStickToStart",
    "onFollowingChanged",
    "onEndReached",
    "onEndReachedThreshold",
    "onStartReached",
    "onStartReachedThreshold",
    "onViewableItemsChanged",
    "rowMenu",
    "rowMenuCustomChildren",
    "onSetupRowMenu",
    "estimatedItemHeight",
    "estimatedItemWidth",
    "ref",
] as const satisfies (keyof ListViewProps)[];

/**
 * Renders a Gtk.ListView from declarative items or sections, with per-row rendering,
 * controlled selection, and controlled tree expansion.
 *
 * The view scrolls only inside a `GtkScrolledWindow`; anywhere else it asks for the height of all its rows. GTK keeps
 * about 200 items bound around the rows on screen, and each of them has a mounted row.
 */
const ListView: ListViewComponent = function ListView(props: ListViewProps): ReactNode {
    const { renderItem, renderHeader, rowProps, expanderDescriptions, shouldRecycle, ref } = props;
    const width = props.estimatedItemWidth ?? -1;
    const height = props.estimatedItemHeight ?? -1;
    const rest = omit(props, LIST_VIEW_PROPS);
    const [view, refCallback, viewRef] = useWidgetRef<Gtk.ListView>(ref);
    const follower = useStickyEdge(view, props);
    useFirstHeader(viewRef, props, follower);
    const { collection, selection } = useCollection({ ...props, componentName: "ListView", view });

    const [factory, cells] = useCollectionCells({
        state: collection.state,
        render: renderItem,
        hasExpander: true,
        expanderDescriptions,
        width,
        height,
        shouldRecycle,
        isRow: true,
        rowProps,
    });

    const [headerFactory, headers] = useCollectionHeaders({ render: renderHeader, width, height });

    return (
        <>
            <GtkListView
                ref={refCallback}
                model={selection}
                factory={factory}
                headerFactory={renderHeader == null ? null : headerFactory}
                {...rest}
                controllers={
                    <>
                        {props.controllers}
                        <RowMenu {...props} view={view} state={collection.state} />
                    </>
                }
            />
            {cells}
            {headers}
            <ViewabilityReporters {...props} view={view} state={collection.state} />
        </>
    );
} as ListViewComponent;

export { ListView };
