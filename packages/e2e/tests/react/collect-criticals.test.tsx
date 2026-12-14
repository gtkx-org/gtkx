import { GtkBox, GtkGridLayoutChild, GtkLabel } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { expect, it } from "vitest";
import { collectCriticals } from "../helpers/criticals.js";

it("collects a critical GTK logs through structured logging", async () => {
    const criticals = await collectCriticals(async () => {
        await render(
            <GtkBox>
                <GtkGridLayoutChild column={1}>
                    <GtkLabel />
                </GtkGridLayoutChild>
            </GtkBox>,
        );
    });

    expect(criticals).not.toEqual([]);
});
