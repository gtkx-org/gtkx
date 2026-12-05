import { ListItemFactory } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton, GtkListView, GtkNoSelection, GtkScrolledWindow, GtkStringList } from "@gtkx/jsx/gtk";
import { collectWrappers } from "@gtkx/runtime/internal";
import { render, screen, userEvent } from "@gtkx/testing";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { type ReactNode, useState } from "react";
import { expect, it } from "vitest";
import { RELEASE_CASES, expectModelsReleased } from "./helpers/model-release.js";

collectWrappers();
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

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

function Strings(_props: { revision: number }): ReactNode {
    return (
        <GtkScrolledWindow minContentWidth={240} minContentHeight={120}>
            <GtkListView
                model={<GtkNoSelection model={<GtkStringList strings={["alpha"]} />} />}
                factory={<ListItemFactory<Gtk.StringObject> renderItem={() => <Counter />} estimatedItemHeight={40} />}
            />
        </GtkScrolledWindow>
    );
}

it("keeps a row's state across collections once its native item's object was dropped", async () => {
    const { rerender } = await render(<Strings revision={0} />);
    await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Clicked 0" }));
    expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Clicked 1" })).toBeTruthy();

    await collect();
    await rerender(<Strings revision={1} />);
    expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Clicked 1" })).toBeTruthy();
});

it.each(RELEASE_CASES)(
    "frees the models of %s once it unmounts with wrappers collected",
    async (_name, shown, hidden) => {
        await expectModelsReleased(shown, hidden);
    },
);
