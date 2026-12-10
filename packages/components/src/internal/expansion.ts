import { useEffectEvent, useLayoutEffect, useState } from "react";
import type { Collection } from "./collection.js";
import { applyExpansion, expandedIds, watchToggles } from "./collection.js";
import { hasSameIds, useControlledSync } from "./controlled-sync.js";
import { joinParts } from "./keys.js";

type ExpansionOptions = {
    collection: Collection;
    expandedIds?: string[] | null | undefined;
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

function applyControlledExpansion(context: ExpansionContext, requested: string[] | null | undefined): void {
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
 * Keeps GTK's tree expansion on the rows `expandedIds` names, after every change to it or to the data, and reports the
 * rows the user expands or collapses. A row that a change re-creates, such as a tree row that moves, is expanded again
 * by its id.
 */
function useExpansion(options: ExpansionOptions): void {
    const { collection, expandedIds: requested, onExpandedChange } = options;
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
