import { useEffectEvent, useLayoutEffect, useState } from "react";
import type { Collection } from "./collection.js";
import { applyExpansion, expandedIds, watchToggles } from "./collection.js";
import { hasSameIds, useControlledSync, useHeldIds } from "./controlled-sync.js";
import { joinParts } from "./keys.js";

type ExpansionOptions = {
    collection: Collection;
    expandedIds?: readonly string[] | null | undefined;
    defaultExpandedIds?: readonly string[] | undefined;
    onExpandedChange?: ((ids: string[]) => void) | null | undefined;
};

type LastExpansion = { key: string };

type ExpansionContext = {
    collection: Collection;
    last: LastExpansion;
    onExpandedChange?: ((ids: string[]) => void) | null | undefined;
};

function rememberExpansion(context: ExpansionContext, ids: string[]): boolean {
    const key = joinParts(ids);
    const isKnown = context.last.key === key;
    context.last.key = key;

    return isKnown;
}

function reportExpansion(context: ExpansionContext, ids: string[]): void {
    if (!rememberExpansion(context, ids)) {
        context.onExpandedChange?.(ids);
    }
}

function applyControlledExpansion(context: ExpansionContext, requested: readonly string[] | null | undefined): void {
    const { state } = context.collection;

    if (!state.isTree) {
        return;
    }

    applyExpansion(state, requested ?? []);
    const ids = expandedIds(state);

    if (hasSameIds(ids, requested ?? [])) {
        rememberExpansion(context, ids);
    } else {
        reportExpansion(context, ids);
    }
}

/**
 * Keeps GTK's tree expansion on the rows `expandedIds` names, or on the rows the user last expanded when the expansion
 * is left to the user, after every change to it or to the data, and reports the rows the user expands or collapses. A
 * row that a change re-creates, such as a tree row that moves, is expanded again by its id.
 */
function useExpansion(options: ExpansionOptions): void {
    const { collection } = options;
    const { value: requested, onChange: onExpandedChange } = useHeldIds({
        value: options.expandedIds,
        defaultValue: options.defaultExpandedIds,
        onChange: options.onExpandedChange,
        names: ["expandedIds", "defaultExpandedIds", "onExpandedChange"],
    });
    const [last] = useState<LastExpansion>(() => ({ key: "" }));
    const context: ExpansionContext = { collection, last, onExpandedChange };
    const { state } = collection;

    const markDrift = useControlledSync({
        value: requested,
        source: collection,
        apply: (value) => {
            applyControlledExpansion(context, value);
        },
    });

    const onToggle = useEffectEvent(() => {
        reportExpansion(context, expandedIds(state));
        markDrift();
    });

    useLayoutEffect(() => watchToggles(state, onToggle), [state]);
}

export { useExpansion };
