import * as Gtk from "@gtkx/gi/gtk";
import { useSignal } from "@gtkx/react";
import { createSlotPortal } from "@gtkx/react/internal";
import { type ReactNode, useLayoutEffect, useState } from "react";
import type { ListRowProps } from "../types.js";
import {
    type BoundItem,
    type CellRecord,
    type CellStore,
    type CellValues,
    getCellValue,
    useCellRecords,
} from "../item-factory.js";
import { findCellWidget, nameCell } from "./cell-names.js";
import { leaveUnfocusableRows } from "./list-focus.js";

type RowHost = Gtk.ListItem | Gtk.ColumnViewRow;

type ResolvedRowProps = {
    accessibleLabel: string | null;
    accessibleDescription: string | null;
    classNames: string;
    controllers: ListRowProps["controllers"];
    isActivatable: boolean;
    isFocusable: boolean;
    isSelectable: boolean;
};

type RowPropsResolver<H extends RowHost, V> = (record: CellRecord<H>, value: V | null) => ResolvedRowProps | null;
type Resolution<V> = { version: number; value: V; props: ResolvedRowProps };

type RowPropsProps<H extends RowHost, V> = {
    store: CellStore<H>;
    values: CellValues<V>;
    resolve: RowPropsResolver<H, V>;
};

type FindWidget = (host: Gtk.ListItem) => Gtk.Widget | null;
type RowWidgetsProps<V> = RowPropsProps<Gtk.ListItem, V> & { findWidget?: FindWidget | undefined };

type RowWidgetProps = Pick<ResolvedRowProps, "classNames" | "controllers"> & {
    host: Gtk.ListItem;
    itemKey: string;
    findWidget: FindWidget;
};

const findRowWidget: FindWidget = (cell) => findCellWidget(cell)?.getParent() ?? null;

function resolveRowProps(host: RowHost, props: ListRowProps, hasExpander: boolean): ResolvedRowProps {
    return {
        accessibleLabel: props.accessibleLabel ?? null,
        accessibleDescription: props.accessibleDescription ?? null,
        classNames: props.cssClasses?.join(" ") ?? "",
        controllers: props.controllers,
        isActivatable: props.isActivatable ?? true,
        isFocusable: props.isFocusable ?? !(hasExpander || host instanceof Gtk.ColumnViewCell),
        isSelectable: props.isSelectable ?? true,
    };
}

const startingProps = (host: RowHost): ResolvedRowProps => resolveRowProps(host, {}, false);

function applyRowProps(host: RowHost, props: ResolvedRowProps, previous: ResolvedRowProps): void {
    if (
        previous.accessibleLabel !== props.accessibleLabel ||
        previous.accessibleDescription !== props.accessibleDescription
    ) {
        host.accessibleLabel = props.accessibleLabel;
        host.accessibleDescription = props.accessibleDescription;

        if (host instanceof Gtk.ColumnViewCell) {
            nameCell(host);
        }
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

function createRowPropsResolver<H extends RowHost, V>(
    resolve: (record: CellRecord<H>, bound: BoundItem, value: V) => ResolvedRowProps,
    isSameValue: CellValues<V>["isSameValue"],
): RowPropsResolver<H, V> {
    const resolutions: WeakMap<CellRecord<H>, Resolution<V>> = new WeakMap();

    return (record, value) => {
        if (record.bound === null || value === null) {
            return null;
        }

        const cached = resolutions.get(record);

        if (cached?.version === record.version && isSameValue(cached.value, value)) {
            return cached.props;
        }

        const props = resolve(record, record.bound, value);
        resolutions.set(record, { version: record.version, value, props });

        return props;
    };
}

function RowProps<H extends RowHost, V>({ store, values, resolve }: RowPropsProps<H, V>): ReactNode {
    const records = useCellRecords(store);
    const [applied] = useState(() => new WeakMap<H, ResolvedRowProps>());
    const rows = records.map((record) => ({ host: record.host, props: resolve(record, getCellValue(values, record)) }));

    useLayoutEffect(() => {
        let isAnyUnfocused = false;

        for (const { host, props } of rows) {
            if (props !== null) {
                const previous = applied.get(host) ?? startingProps(host);
                applyRowProps(host, props, previous);
                applied.set(host, props);
                isAnyUnfocused ||= previous.isFocusable && !props.isFocusable;
            }
        }

        if (isAnyUnfocused) {
            leaveUnfocusableRows();
        }
    });

    useLayoutEffect(
        () => () => {
            for (const host of store.records.keys()) {
                const props = applied.get(host);

                if (props !== undefined) {
                    applyRowProps(host, startingProps(host), props);
                    applied.delete(host);
                }
            }
        },
        [store, applied],
    );

    return null;
}

function RowWidget({ host, itemKey, classNames, controllers, findWidget }: RowWidgetProps): ReactNode {
    const [widget, setWidget] = useState<Gtk.Widget | null>(null);
    useSignal(host, "notify::item", () => setWidget(findWidget(host)), { isImmediate: true });
    useSignal(widget, "notify::parent", () => setWidget(null));

    useLayoutEffect(() => {
        const names = classNames.split(" ").filter((name) => name !== "" && widget?.hasCssClass(name) === false);

        for (const name of names) {
            widget?.addCssClass(name);
        }

        return () => {
            for (const name of names) {
                widget?.removeCssClass(name);
            }
        };
    }, [widget, classNames]);

    return widget === null ? null : createSlotPortal("controllers", controllers, widget, itemKey);
}

function RowWidgets<V>({ store, values, resolve, findWidget = findCellWidget }: RowWidgetsProps<V>): ReactNode {
    return useCellRecords(store).map((record) => {
        const props = resolve(record, getCellValue(values, record));

        return props === null || (props.classNames === "" && props.controllers == null) ? null : (
            <RowWidget
                key={record.key}
                host={record.host}
                itemKey={record.itemKey}
                classNames={props.classNames}
                controllers={props.controllers}
                findWidget={findWidget}
            />
        );
    });
}

export { createRowPropsResolver, findRowWidget, resolveRowProps, RowProps, RowWidgets, type RowPropsResolver };
