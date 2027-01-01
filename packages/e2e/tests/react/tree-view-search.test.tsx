import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkEntry, GtkSearchEntry, GtkTreeView } from "@gtkx/jsx/gtk";
import { render, userEvent, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { assert, expect, it } from "vitest";
import { gcUntil } from "../helpers/native-utils.js";

const createModel = (names: string[]): Gtk.ListStore => {
    const model = Gtk.ListStore.new([GObject.TYPE_STRING]);

    for (const name of names) {
        model.set(model.append(), [0], [name]);
    }

    return model;
};

const selectedRow = (view: Gtk.TreeView): string | null => {
    const [rows] = view.getSelection().getSelectedRows();

    return rows[0]?.toString() ?? null;
};

const renderSearch = async () => {
    const view = createRef<Gtk.TreeView>();
    const search = createRef<Gtk.SearchEntry>();
    const entry = createRef<Gtk.Entry>();

    await render(
        <GtkBox>
            <GtkSearchEntry ref={search} />
            <GtkEntry ref={entry} />
            <GtkTreeView ref={view} model={createModel(["Backlog", "Doing", "Done", "Docs"])} searchColumn={0} />
        </GtkBox>,
    );

    assert(view.current !== null && search.current !== null && entry.current !== null);

    return { view: view.current, search: search.current, entry: entry.current };
};

it("lets another entry take the place of a search entry in a tree view", async () => {
    const { view, search, entry } = await renderSearch();

    view.setSearchEntry(search);
    expect(view.getSearchEntry()).toBe(search);
    view.setSearchEntry(entry);
    expect(view.getSearchEntry()).toBe(entry);
    view.setSearchEntry(search);
    await gcUntil(() => false, 3);
    expect(view.getSearchEntry()).toBe(search);
    view.setSearchEntry(null);
    expect(view.getSearchEntry()).toBeNull();
});

it("finds the rows of a tree view from a search entry", async () => {
    const { view, search } = await renderSearch();
    view.setSearchEntry(search);
    await userEvent.type(search, "Do");

    await waitFor(() => {
        expect(selectedRow(view)).toBe("1");
    });

    await userEvent.keyboard("{ArrowDown}");
    expect(selectedRow(view)).toBe("2");
    await userEvent.keyboard("{Control>}g{/Control}");
    expect(selectedRow(view)).toBe("3");
    await userEvent.keyboard("{ArrowUp}");
    expect(selectedRow(view)).toBe("2");
    expect(search.getText()).toBe("Do");

    view.setSearchEntry(null);
    await userEvent.keyboard("{ArrowDown}");
    expect(selectedRow(view)).toBe("2");
});
