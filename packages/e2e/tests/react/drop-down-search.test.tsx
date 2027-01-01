import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwComboRow, AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { GtkDropDown, GtkStringList } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const TYPES = ["bigint", "integer", "text"];
const expression = Gtk.PropertyExpression.new(Gtk.StringObject, null, "string");

const openSearch = async (name: string): Promise<Gtk.Widget> => {
    const control = screen.getByName(name);
    control.activate();

    return screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX);
};

describe.runIf(future.v3UseGlitter)("the search field of a list of choices", () => {
    it("chooses the first match of a drop-down with Enter", async () => {
        await render(
            <GtkDropDown
                name="type"
                enableSearch
                defaultSelected={2}
                expression={expression}
                model={<GtkStringList strings={TYPES} />}
            />,
        );

        await userEvent.type(await openSearch("type"), "int{Enter}");

        await waitFor(() => {
            expect(screen.getByName("type", { as: Gtk.DropDown }).getSelected()).toBe(1);
        });
    });

    it("chooses the first match of a combo row with Enter", async () => {
        await render(
            <AdwPreferencesGroup>
                <AdwComboRow
                    name="type"
                    title="Type"
                    enableSearch
                    defaultSelected={2}
                    expression={expression}
                    model={<GtkStringList strings={TYPES} />}
                />
            </AdwPreferencesGroup>,
        );

        await userEvent.type(await openSearch("type"), "int{Enter}");

        await waitFor(() => {
            expect(screen.getByName("type", { as: Adw.ComboRow }).getSelected()).toBe(1);
        });
    });

    it("logs nothing in a drop-down that has no items yet", async () => {
        await render(<GtkDropDown name="type" enableSearch expression={expression} />);
        const criticals = await collectCriticals(async () => userEvent.type(await openSearch("type"), "a{Escape}"));
        expect(criticals).toEqual([]);
    });
});
