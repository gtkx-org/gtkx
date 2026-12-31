import type * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwActionRow, AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { GtkBox, GtkLabel, GtkListBox, GtkListBoxRow } from "@gtkx/jsx/gtk";
import { act, render, screen } from "@gtkx/testing";
import { Activity, createRef } from "react";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { gcUntil } from "../helpers/native-utils.js";

type ContactsProps = { names: string[]; hiddenName?: string; visible?: boolean };

const list = createRef<Gtk.ListBox>();

const Contacts = ({ names, hiddenName, visible = true }: ContactsProps) => (
    <GtkListBox ref={list} visible={visible}>
        {names.map((name, index) => (
            <Activity key={name} mode={name === hiddenName ? "hidden" : "visible"}>
                <GtkListBoxRow
                    name={name}
                    header={name[0] === names[index - 1]?.[0] ? null : <GtkLabel label={`Letter ${name[0]}`} />}
                >
                    <GtkLabel label={name} />
                </GtkListBoxRow>
            </Activity>
        ))}
    </GtkListBox>
);

const rowsIn = (box: Gtk.ListBox | null): Gtk.ListBoxRow[] => {
    const rows: Gtk.ListBoxRow[] = [];

    for (let row = box?.getRowAtIndex(0) ?? null; row !== null; row = box?.getRowAtIndex(rows.length) ?? null) {
        rows.push(row);
    }

    return rows;
};

const readList = (): (string | null)[] =>
    rowsIn(list.current)
        .filter((row) => row.getVisible())
        .flatMap((row) => {
            const header = row.getHeader();

            return header instanceof Gtk.Label && header.getParent() === list.current
                ? [header.getLabel(), row.getName()]
                : [row.getName()];
        });

describe("Headers of list box rows", () => {
    it("shows the header of each row above it", async () => {
        await render(<Contacts names={["Ada", "Alan", "Bob"]} />);
        expect(readList()).toEqual(["Letter A", "Ada", "Alan", "Letter B", "Bob"]);
        expect(screen.getByText("Letter A")).toBeVisible();
    });

    it("follows rows that arrive, move and leave", async () => {
        const { rerender } = await render(<Contacts names={["Ada"]} />);
        await rerender(<Contacts names={["Ada", "Alan", "Bob", "Cleo"]} />);
        expect(readList()).toEqual(["Letter A", "Ada", "Alan", "Letter B", "Bob", "Letter C", "Cleo"]);
        await rerender(<Contacts names={["Cleo", "Bob", "Alan", "Ada"]} />);
        expect(readList()).toEqual(["Letter C", "Cleo", "Letter B", "Bob", "Letter A", "Alan", "Ada"]);
        await rerender(<Contacts names={["Bob", "Ada"]} />);
        expect(readList()).toEqual(["Letter B", "Bob", "Letter A", "Ada"]);
        expect(screen.queryByText("Letter C")).toBeNull();
    });

    it("shows the first header of a list whose rows had none", async () => {
        const row = (header: string | null) => (
            <GtkListBox ref={list}>
                <GtkListBoxRow name="Ada" header={header === null ? null : <GtkLabel key={header} label={header} />} />
            </GtkListBox>
        );

        const { rerender } = await render(row(null));
        await rerender(row("Letter A"));
        expect(readList()).toEqual(["Letter A", "Ada"]);
        await rerender(row("Favorites"));
        expect(readList()).toEqual(["Favorites", "Ada"]);
        expect(screen.queryByText("Letter A")).toBeNull();
        await rerender(row(null));
        expect(readList()).toEqual(["Ada"]);
        expect(screen.queryByText("Favorites")).toBeNull();
    });

    it("hides the header of a row that an Activity hides, and shows it again", async () => {
        const names = ["Ada", "Bob"];
        const { rerender } = await render(<Contacts names={names} hiddenName="Bob" />);
        expect(screen.queryByText("Letter B")).toBeNull();
        await rerender(<Contacts names={names} />);
        expect(readList()).toEqual(["Letter A", "Ada", "Letter B", "Bob"]);
        await rerender(<Contacts names={names} hiddenName="Ada" />);
        expect(readList()).toEqual(["Letter B", "Bob"]);
        expect(screen.queryByText("Letter A")).toBeNull();
    });

    it("shows the headers that changed while the list was hidden", async () => {
        const { rerender } = await render(<Contacts names={["Ada", "Bob"]} />);
        await rerender(<Contacts names={["Bob", "Cleo"]} visible={false} />);
        await rerender(<Contacts names={["Bob", "Cleo"]} />);
        expect(readList()).toEqual(["Letter B", "Bob", "Letter C", "Cleo"]);
        expect(screen.queryByText("Letter A")).toBeNull();
    });

    it("shows the headers of rows in the list of a preferences group", async () => {
        const row = createRef<Adw.ActionRow>();

        await render(
            <AdwPreferencesGroup>
                <AdwActionRow ref={row} title="Wi-Fi" header={<GtkLabel label="Network" />} />
            </AdwPreferencesGroup>,
        );

        expect(screen.getByText("Network")).toBeVisible();
        expect(row.current?.getHeader()?.getParent()).toBe(row.current?.getParent());
    });

    it("leaves the headers to a function that the app sets", async () => {
        const { rerender } = await render(<Contacts names={["Ada", "Bob"]} />);

        await act(() => {
            list.current?.setHeaderFunc((row) => {
                row.setHeader(new Gtk.Label({ label: `Contact ${row.getName()}` }));
            });
        });

        await rerender(<Contacts names={["Ada", "Cleo"]} />);
        expect(readList()).toEqual(["Contact Ada", "Ada", "Contact Cleo", "Cleo"]);
    });

    it("removes a list whose rows have headers without GTK criticals", async () => {
        const page = (isShown: boolean) => <GtkBox>{isShown && <Contacts names={["Ada", "Bob"]} />}</GtkBox>;

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(page(true));
            const witness = new WeakRef(rowsIn(list.current)[0] ?? page);
            await rerender(page(false));
            await gcUntil(() => witness.deref() === undefined);
        });

        expect(criticals).toEqual([]);
        expect(screen.queryByText("Letter A")).toBeNull();
    });
});
