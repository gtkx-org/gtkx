import type { ReactElement } from "react";
import { useLayoutEffect, useMemo, useState } from "react";
import type { ExpansionProps, ListItem, ListSection, SelectionProps } from "../types.js";
import { type Collection, createCollectionState, syncCollection } from "./collection.js";
import { useExpansion } from "./expansion.js";
import type { ItemView } from "./item-view.js";
import { useSelection } from "./selection.js";

type CollectionDataOptions = {
    /** The name of the component, for the development warning. */
    componentName: string;
    items?: readonly ListItem[] | undefined;
    sections?: readonly ListSection[] | undefined;
    isFlat?: boolean | undefined;
};

type CollectionOptions = CollectionDataOptions &
    SelectionProps &
    ExpansionProps & {
        /** The view that shows the collection, which keeps its place when its selection model is replaced. */
        view: ItemView | null;
    };

type CollectionResult = {
    collection: Collection;
    selection: ReactElement;
};

/**
 * Keeps the component's collection model in step with its data, in a layout effect of the commit that rendered it. The
 * model starts empty, so a column view holds its columns before it holds rows.
 */
function useCollectionData(options: CollectionDataOptions): Collection {
    const { componentName, items, sections, isFlat } = options;
    const source = useMemo(() => ({ items, sections, isFlat: isFlat === true }), [items, sections, isFlat]);
    const [state] = useState(() => createCollectionState(componentName));

    useLayoutEffect(() => {
        syncCollection(state, source);
    }, [state, source]);

    return useMemo(() => ({ state, source }), [state, source]);
}

function useCollection(options: CollectionOptions): CollectionResult {
    const collection = useCollectionData(options);

    const expansion = useExpansion({
        collection,
        expandedIds: options.expandedIds,
        defaultExpandedIds: options.defaultExpandedIds,
        onExpandedChange: options.onExpandedChange,
    });

    const selection = useSelection({
        collection,
        expansion,
        view: options.view,
        selectedIds: options.selectedIds,
        defaultSelectedIds: options.defaultSelectedIds,
        onSelectionChanged: options.onSelectionChanged,
        selectionMode: options.selectionMode,
    });

    return { collection, selection };
}

export { useCollection, useCollectionData };
