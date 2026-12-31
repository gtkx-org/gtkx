import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { GtkGridView } from "@gtkx/jsx/gtk";
import { omit } from "@gtkx/utils";
import type { GridViewProps } from "./types.js";
import { useCollectionCells } from "./internal/collection-cells.js";
import { RowMenu } from "./internal/row-menu.js";
import { useCollection } from "./internal/use-collection.js";
import { useWidgetRef } from "./internal/use-widget-ref.js";
import { ViewabilityReporters } from "./internal/viewable-items.js";
import { useStickyEdge } from "./use-stick-to-end.js";

/** Call signature of {@link GridView}, generic in the item value and item id types. */
type GridViewComponent = <T = unknown, I extends string = string>(props: GridViewProps<T, I>) => ReactNode;

const GRID_VIEW_PROPS = [
    "items",
    "renderItem",
    "rowProps",
    "selectedIds",
    "defaultSelectedIds",
    "onSelectionChanged",
    "selectionMode",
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
] as const satisfies (keyof GridViewProps)[];

/**
 * Renders a Gtk.GridView of uniform cells from declarative items, with per-cell
 * rendering and controlled selection.
 *
 * The view scrolls only inside a `GtkScrolledWindow`; anywhere else it asks for the height of all its rows. GTK keeps
 * about 30 items bound for each of its `maxColumns` around the ones on screen, and each of them has a mounted cell.
 *
 * Orca does not read the `accessibleLabel` of the view. Give the name to a `GtkBox` around the view that has the
 * `accessibleRole` `Gtk.AccessibleRole.GROUP`.
 */
const GridView: GridViewComponent = function GridView(props: GridViewProps): ReactNode {
    const { renderItem, rowProps, shouldRecycle, ref } = props;
    const rest = omit(props, GRID_VIEW_PROPS);
    const [view, refCallback] = useWidgetRef<Gtk.GridView>(ref);
    const { collection, selection } = useCollection({ ...props, componentName: "GridView", view, isFlat: true });

    const [factory, cells] = useCollectionCells({
        state: collection.state,
        render: renderItem,
        hasExpander: false,
        width: props.estimatedItemWidth ?? -1,
        height: props.estimatedItemHeight ?? -1,
        shouldRecycle,
        isRow: true,
        rowProps,
    });

    useStickyEdge(view, props);

    return (
        <>
            <GtkGridView
                ref={refCallback}
                model={selection}
                factory={factory}
                {...rest}
                controllers={
                    <>
                        {props.controllers}
                        <RowMenu {...props} view={view} state={collection.state} />
                    </>
                }
            />
            {cells}
            <ViewabilityReporters {...props} view={view} state={collection.state} />
        </>
    );
} as GridViewComponent;

export { GridView };
