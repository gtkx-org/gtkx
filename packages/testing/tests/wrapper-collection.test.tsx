import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkCheckButton, GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";
import { collectWrappers } from "@gtkx/runtime/internal";
import { render, screen, userEvent } from "@gtkx/testing";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { collectCriticals } from "./criticals.js";

const collect = async (): Promise<void> => {
    for (let round = 0; round < 6; round++) {
        gc();
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
};

collectWrappers();
setFlagsFromString("--expose-gc");

const gc = runInNewContext("gc") as () => void;

it("cycles between duplicate mnemonics across collections", async () => {
    await render(
        <GtkBox>
            <GtkEntry name="source" />
            <GtkCheckButton name="first" label="_Remember first" useUnderline />
            <GtkCheckButton name="second" label="_Remember second" useUnderline />
        </GtkBox>,
    );

    const source = screen.getByName("source");
    await userEvent.click(source);
    await userEvent.keyboard(source, "{Alt>}r{/Alt}");
    const first = screen.getByName("first");
    const second = screen.getByName("second");
    const next = first.hasFocus() ? second : first;
    await collect();
    await userEvent.keyboard(source, "{Alt>}r{/Alt}");
    expect(next).toHaveFocus();
});

it("names a label's link after the label is removed", async () => {
    const { rerender } = await render(<GtkLabel useMarkup label='Read <a href="docs:1">the docs</a>' />);
    const link = screen.getByRole(Gtk.AccessibleRole.LINK, { as: Gtk.Accessible });
    await rerender(<GtkBox />);
    await collect();
    expect(link).toHaveAccessibleName("the docs");
});

it("collects a closed tooltip without criticals", async () => {
    await render(<GtkButton label="Save" tooltipText="Save the file" />);
    const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" });

    const criticals = await collectCriticals(async () => {
        for (let round = 0; round < 3; round++) {
            await userEvent.hover(button);
            await userEvent.unhover(button);
            await collect();
        }
    });

    expect(criticals).toEqual([]);
});
