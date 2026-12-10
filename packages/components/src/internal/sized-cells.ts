import * as Gtk from "@gtkx/gi/gtk";
import { useLatestRef } from "@gtkx/react/internal";
import { createLogger, type Logger } from "@gtkx/utils";
import { useLayoutEffect, useState } from "react";
import type { CellStoreOptions } from "../item-factory.js";

/** The size of the deprecated estimates; `-1` leaves a dimension to the cell. */
type CellSize = {
    width: number;
    height: number;
};

type SizedHost = Gtk.ListItem | Gtk.ListHeader;

const placeholders: WeakSet<Gtk.Widget> = new WeakSet();
const log: Logger = createLogger("components");
const deprecation = { hasWarned: false };

const isEstimated = ({ width, height }: CellSize): boolean => width !== -1 || height !== -1;

function warnEstimatedSize(size: CellSize): void {
    if (process.env.NODE_ENV === "production" || deprecation.hasWarned || !isEstimated(size)) {
        return;
    }

    deprecation.hasWarned = true;
    log.warn(
        "estimatedItemHeight and estimatedItemWidth are deprecated and will be removed in GTKX 3. Remove them; a " +
            "cell that needs a minimum size can render a widget with heightRequest or widthRequest.",
    );
}

/**
 * GTK makes a list item unfocusable when the first child it gets takes the focus itself. The components keep their
 * rows focusable unless told otherwise, as a column view keeps its cells unfocusable, so a list item that is not a
 * column view cell is made focusable before it gets a child.
 */
function keepFocusable(host: SizedHost): void {
    if (host instanceof Gtk.ListItem && !(host instanceof Gtk.ColumnViewCell)) {
        host.setFocusable(true);
    }
}

/** Gives an empty cell a blank of the estimated size, which it keeps until its content renders. */
function fillEmpty(host: SizedHost, size: CellSize): void {
    if (!isEstimated(size) || host.getChild() !== null) {
        return;
    }

    const placeholder = new Gtk.Box({ widthRequest: size.width, heightRequest: size.height });
    placeholders.add(placeholder);
    host.setChild(placeholder);
}

function resizePlaceholder(host: SizedHost, size: CellSize): void {
    const child = host.getChild();

    if (child !== null && placeholders.has(child)) {
        child.setSizeRequest(size.width, size.height);
    }
}

/**
 * Creates the cell store of a list component once, with the work it does on each new or bound host, and keeps the
 * blanks of the deprecated estimates at the latest estimate.
 */
function useSizedCells<C extends { store: { records: ReadonlyMap<SizedHost, unknown> } }>(
    create: (options: CellStoreOptions<SizedHost>) => C,
    width: number,
    height: number,
): C {
    const size = useLatestRef<CellSize>({ width, height });
    const [cells] = useState(() =>
        create({
            setup: keepFocusable,
            prepare: (host) => {
                fillEmpty(host, size.current);
            },
        }),
    );

    useLayoutEffect(() => {
        warnEstimatedSize(size.current);

        for (const host of cells.store.records.keys()) {
            resizePlaceholder(host, size.current);
        }
    }, [cells, size, width, height]);

    return cells;
}

export { useSizedCells };
