import { ListItemFactory, type ListItemRenderer } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton, GtkListView, GtkNoSelection, GtkScrolledWindow, GtkStringList } from "@gtkx/jsx/gtk";
import { collectWrappers } from "@gtkx/runtime/internal";
import { render, screen, userEvent } from "@gtkx/testing";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { type ReactNode, useState } from "react";
import { expect, it } from "vitest";
import { RELEASE_CASES, expectModelsReleased } from "./helpers/model-release.js";
import { MountedText } from "./helpers/mounted-text.js";

type StringsProps = {
    revision: number;
    strings?: string[];
    renderItem?: ListItemRenderer<Gtk.StringObject>;
};

const collect = async (): Promise<void> => {
    for (let round = 0; round < 6; round++) {
        gc();
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
};

function Counter(): ReactNode {
    const [count, setCount] = useState(0);

    return (
        <GtkButton
            label={`Clicked ${String(count)}`}
            onClicked={() => {
                setCount(count + 1);
            }}
        />
    );
}

function Strings({ strings = ["alpha"], renderItem = () => <Counter /> }: StringsProps): ReactNode {
    return (
        <GtkScrolledWindow minContentWidth={240} minContentHeight={120}>
            <GtkListView
                model={<GtkNoSelection model={<GtkStringList strings={strings} />} />}
                factory={<ListItemFactory<Gtk.StringObject> renderItem={renderItem} estimatedItemHeight={40} />}
            />
        </GtkScrolledWindow>
    );
}

collectWrappers();
setFlagsFromString("--expose-gc");

const gc = runInNewContext("gc") as () => void;

it("keeps a row's state across collections once its native item's object was dropped", async () => {
    const { rerender } = await render(<Strings revision={0} />);
    await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Clicked 0" }));
    expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Clicked 1" })).toBeTruthy();
    await collect();
    await rerender(<Strings revision={1} />);
    expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Clicked 1" })).toBeTruthy();
});

it("unmounts the cell of a removed row that a test holds after a collection", async () => {
    const mounted = new Set<string>();

    const renderItem: ListItemRenderer<Gtk.StringObject> = ({ item }) => (
        <MountedText text={item.getString()} mounted={mounted} />
    );

    const { rerender } = await render(<Strings revision={0} strings={["alpha", "beta"]} renderItem={renderItem} />);
    await screen.findByText("beta");
    await collect();
    const rows = await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);
    await rerender(<Strings revision={1} strings={["alpha"]} renderItem={renderItem} />);
    expect(rows.filter((row) => row.getParent() === null)).not.toHaveLength(0);
    expect([...mounted]).toEqual(["alpha"]);
});

it.each(RELEASE_CASES)(
    "frees the models of %s once it unmounts with wrappers collected",
    async (_name, shown, hidden) => {
        await expectModelsReleased(shown, hidden);
    },
);
