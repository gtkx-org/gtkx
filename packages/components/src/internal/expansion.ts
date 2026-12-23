import { createLogger, type Logger } from "@gtkx/utils";
import { useEffectEvent, useLayoutEffect, useState } from "react";
import { future } from "virtual:gtkx-config";
import type { Collection, CollectionState } from "./collection.js";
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

const log: Logger = createLogger("components");
let hasWarned = false;

function warnDroppedIds(): void {
    if (hasWarned || process.env.NODE_ENV === "production") {
        return;
    }

    hasWarned = true;
    log.warn(
        "onExpandedChange left out ids of expandedIds whose rows do not show expanded, such as those inside a " +
            "collapsed row or not loaded yet. GTKX 3 will keep them; set future.v3KeptExpandedIds to keep them now.",
    );
}

/** The ids `onExpandedChange` reports: those of every row that shows expanded, or under the flag every kept id. */
function reportedIds(state: CollectionState): readonly string[] {
    return future.v3KeptExpandedIds ? state.keptIds : expandedIds(state);
}

function rememberExpansion(context: ExpansionContext, ids: readonly string[]): boolean {
    const key = joinParts(ids);
    const isKnown = context.last.key === key;
    context.last.key = key;

    return isKnown;
}

function reportExpansion(context: ExpansionContext, ids: readonly string[]): void {
    const { collection, onExpandedChange } = context;

    if (rememberExpansion(context, ids) || onExpandedChange == null) {
        return;
    }

    if (!hasSameIds(ids, collection.state.keptIds)) {
        warnDroppedIds();
    }

    onExpandedChange([...ids]);
}

function applyControlledExpansion(context: ExpansionContext, requested: readonly string[] | null | undefined): void {
    const { state } = context.collection;

    if (!state.isTree) {
        return;
    }

    applyExpansion(state, requested ?? []);
    const ids = reportedIds(state);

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
 *
 * @returns Another object each time the expansion is applied, which can hide rows or show others.
 */
function useExpansion(options: ExpansionOptions): object {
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

    const { applied, markDrift } = useControlledSync({
        value: requested,
        source: collection,
        apply: (value) => {
            applyControlledExpansion(context, value);
        },
    });

    const onToggle = useEffectEvent(() => {
        reportExpansion(context, reportedIds(state));
        markDrift();
    });

    useLayoutEffect(() => watchToggles(state, onToggle), [state]);

    return applied;
}

export { useExpansion };
