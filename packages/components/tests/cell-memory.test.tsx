import { ListItemFactory } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkInscription,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { ReactNode } from "react";
import { expect, it } from "vitest";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

const COLUMNS = 10;
/** Few enough that GTK keeps a row for each. */
const strings = Array.from({ length: 200 }, (_, index) => String(index));

const measureHeap = async (): Promise<number> => {
    for (let round = 0; round < 6; round++) {
        gc();
        await new Promise((resolve) => setTimeout(resolve, 20));
    }

    return process.memoryUsage().heapUsed;
};

const factory = (
    <ListItemFactory
        itemClass={Gtk.StringObject}
        renderItem={({ item }) => <GtkInscription text={item.getString()} />}
    />
);

const drawTable = (columns: number): ReactNode => (
    <GtkScrolledWindow>
        <GtkColumnView model={<GtkNoSelection model={<GtkStringList strings={strings} />} />}>
            {Array.from({ length: columns }, (_, column) => (
                <GtkColumnViewColumn key={column} title={String(column)} factory={factory} />
            ))}
        </GtkColumnView>
    </GtkScrolledWindow>
);

const drawBox = (columns: number): ReactNode => (
    <GtkScrolledWindow>
        <GtkBox>
            {Array.from({ length: columns * strings.length }, (_, index) => (
                <GtkInscription key={index} text={String(index)} />
            ))}
        </GtkBox>
    </GtkScrolledWindow>
);

/** Measures the heap that each text takes in the columns that `draw` adds to the first one. */
const measureText = async (draw: (columns: number) => ReactNode): Promise<number> => {
    const { rerender, unmount } = await render(draw(1));
    const before = await measureHeap();
    await rerender(draw(1 + COLUMNS));
    const added = (await measureHeap()) - before;
    await unmount();

    return added / (COLUMNS * strings.length);
};

it("adds little to the memory of what a ListItemFactory cell renders", { timeout: 120_000 }, async () => {
    const child = await measureText(drawBox);
    const cell = await measureText(drawTable);

    expect(cell / child).toBeLessThan(2.4);
});
