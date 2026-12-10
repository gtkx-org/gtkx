import type * as Gtk from "@gtkx/gi/gtk";
import { type ReactNode, useLayoutEffect, useState } from "react";
import type { ListRowProps } from "../types.js";
import { type BoundItem, type CellRecord, type CellStore, useCellRecords } from "../item-factory.js";

type RowHost = Gtk.ListItem | Gtk.ColumnViewRow;

type ResolvedRowProps = {
    accessibleLabel: string | null;
    accessibleDescription: string | null;
    isActivatable: boolean;
    isFocusable: boolean;
    isSelectable: boolean;
};

/** Resolves the props of the row a record holds. */
type RowPropsResolver<H extends RowHost> = (record: CellRecord<H>, bound: BoundItem) => ResolvedRowProps;

type Resolution<H extends RowHost> = {
    version: number;
    resolve: RowPropsResolver<H>;
    props: ResolvedRowProps;
};

type RowPropsProps<H extends RowHost> = {
    store: CellStore<H>;
    resolve: RowPropsResolver<H>;
};

/**
 * The props of a row: what `props` sets, and each row's default for the rest. A row that draws a tree expander is not
 * focusable by default, so that the keyboard focus lands on the expander, whose keys expand and collapse the row.
 */
function resolveRowProps(props: ListRowProps, hasExpander: boolean): ResolvedRowProps {
    return {
        accessibleLabel: props.accessibleLabel ?? null,
        accessibleDescription: props.accessibleDescription ?? null,
        isActivatable: props.isActivatable ?? true,
        isFocusable: props.isFocusable ?? !hasExpander,
        isSelectable: props.isSelectable ?? true,
    };
}

const DEFAULT_ROW_PROPS = resolveRowProps({}, false);

function applyRowProps(host: RowHost, props: ResolvedRowProps, previous: ResolvedRowProps): void {
    if (previous.accessibleLabel !== props.accessibleLabel) {
        host.accessibleLabel = props.accessibleLabel;
    }

    if (previous.accessibleDescription !== props.accessibleDescription) {
        host.accessibleDescription = props.accessibleDescription;
    }

    if (previous.isActivatable !== props.isActivatable) {
        host.setActivatable(props.isActivatable);
    }

    if (previous.isFocusable !== props.isFocusable) {
        host.setFocusable(props.isFocusable);
    }

    if (previous.isSelectable !== props.isSelectable) {
        host.setSelectable(props.isSelectable);
    }
}

function resolutionOf<H extends RowHost>(
    resolutions: WeakMap<CellRecord<H>, Resolution<H>>,
    record: CellRecord<H>,
    resolve: RowPropsResolver<H>,
): ResolvedRowProps | null {
    if (record.bound === null) {
        return null;
    }

    const cached = resolutions.get(record);

    if (cached?.version === record.version && cached.resolve === resolve) {
        return cached.props;
    }

    const props = resolve(record, record.bound);
    resolutions.set(record, { version: record.version, resolve, props });

    return props;
}

/**
 * Applies the props of the bound rows of a store, resolving a row again when it renders again: when it is bound, when
 * its item's value changes, when `resolve` changes, and when a position or an expansion that the resolver read
 * changes. Rows start with each prop's default, and go back to it when this unmounts.
 */
function RowProps<H extends RowHost>({ store, resolve }: RowPropsProps<H>): ReactNode {
    const records = useCellRecords(store);
    const [resolutions] = useState(() => new WeakMap<CellRecord<H>, Resolution<H>>());
    const [applied] = useState(() => new WeakMap<H, ResolvedRowProps>());
    const rows = records.map((record) => ({ host: record.host, props: resolutionOf(resolutions, record, resolve) }));

    useLayoutEffect(() => {
        for (const { host, props } of rows) {
            if (props !== null) {
                applyRowProps(host, props, applied.get(host) ?? DEFAULT_ROW_PROPS);
                applied.set(host, props);
            }
        }
    });

    useLayoutEffect(
        () => () => {
            for (const host of store.records.keys()) {
                const props = applied.get(host);

                if (props !== undefined) {
                    applyRowProps(host, DEFAULT_ROW_PROPS, props);
                    applied.delete(host);
                }
            }
        },
        [store, applied],
    );

    return null;
}

export { resolveRowProps, RowProps, type ResolvedRowProps };
