import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { GtkListView } from "@gtkx/jsx/gtk";
import { omit } from "@gtkx/utils";
import type { ListViewProps } from "./types.js";
import { useCollectionCells, useCollectionHeaders } from "./internal/collection-cells.js";
import { showFirstHeader } from "./internal/first-header.js";
import { useCollection } from "./internal/use-collection.js";
import { useWidgetRef } from "./internal/use-widget-ref.js";
import { useFollower } from "./use-stick-to-end.js";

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
    const { renderItem, renderHeader, rowProps, expanderDescriptions, shouldRecycle, ref } = props;
    const width = props.estimatedItemWidth ?? -1;
    const height = props.estimatedItemHeight ?? -1;
    const rest = omit(props, LIST_VIEW_PROPS);
    const [view, refCallback, viewRef] = useWidgetRef<Gtk.ListView>(ref);
    const follower = useFollower(props.shouldStickToEnd === true ? view : null);
    const { collection, selection } = useCollection({
        ...props,
        view,
        onSectionsFilled: () => showFirstHeader(viewRef.current, follower),
    });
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
            />
            {cells}
            {headers}
        </>
    );
}

export { ListView };
