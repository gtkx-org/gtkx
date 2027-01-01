import * as Gtk from "@gtkx/gi/gtk";
import { GtkFileChooserWidget, GtkWindow } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { assert, describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { gcUntil } from "../helpers/native-utils.js";

const createFilter = (name: string): Gtk.FileFilter => {
    const filter = new Gtk.FileFilter({ name });
    filter.addSuffix("png");

    return filter;
};

const filterNames = (chooser: Gtk.FileChooser): (string | null)[] =>
    [...chooser.getFilters()].map((filter) => (filter instanceof Gtk.FileFilter ? filter.getName() : null));

const renderChooser = async (): Promise<Gtk.FileChooser> => {
    const ref = createRef<Gtk.FileChooserWidget>();
    await render(<GtkFileChooserWidget ref={ref} action={Gtk.FileChooserAction.SAVE} />);
    assert(ref.current !== null);

    return ref.current;
};

const renderNative = async (): Promise<Gtk.FileChooser> => {
    const ref = createRef<Gtk.Window>();
    await render(<GtkWindow ref={ref} />, { wrapper: null });

    return Gtk.FileChooserNative.new("Export", ref.current, Gtk.FileChooserAction.SAVE, null, null);
};

describe.each([
    { name: "GtkFileChooserWidget", createChooser: renderChooser },
    { name: "GtkFileChooserNative", createChooser: renderNative },
])("a filter removed from a $name", ({ createChooser }) => {
    it("still works and can be added again", async () => {
        const chooser = await createChooser();
        const filter = createFilter("Images");

        const criticals = await collectCriticals(async () => {
            chooser.addFilter(filter);
            chooser.addFilter(createFilter("Photos"));
            chooser.setFilter(filter);
            chooser.removeFilter(filter);
            await gcUntil(() => false, 5);
        });

        expect(filter.getName()).toBe("Images");
        expect(filterNames(chooser)).toEqual(["Photos"]);
        chooser.addFilter(filter);
        expect(filterNames(chooser)).toEqual(["Photos", "Images"]);
        expect(criticals).toEqual([]);
    });
});
