import type { ListItem, ListSection } from "@gtkx/components";
import type { ReactNode } from "react";
import { ColumnView, GridView, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { act, render, userEvent } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { future } from "virtual:gtkx-config";
import { frames } from "./helpers/frames.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

type ViewDraw = (ref: (view: View | null) => void, mode?: Gtk.SelectionMode) => ReactNode;

const ids = Array.from({ length: 30 }, (_, index) => String(index));
const items: ListItem<string>[] = ids.map((id) => ({ id, value: `note ${id}` }));
const tree: ListItem<string>[] = ids.map((id) => ({
    id,
    value: `note ${id}`,
    children: [{ id: `${id}/child`, value: `child of ${id}` }],
}));
const sections: ListSection<string, string>[] = [0, 1, 2].map((section) => ({
    id: `section ${String(section)}`,
    value: `Section ${String(section)}`,
    data: items.slice(section * 10, section * 10 + 10),
}));

const renderNote = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} heightRequest={40} />;

const drawList: ViewDraw = (ref, mode) => (
    <ListView ref={ref} items={items} selectionMode={mode} renderItem={renderNote} />
);

const views: [string, ViewDraw][] = [
    ["ListView", drawList],
    [
        "GridView",
        (ref, mode) => <GridView ref={ref} items={items} selectionMode={mode} maxColumns={1} renderItem={renderNote} />,
    ],
    [
        "ColumnView",
        (ref, mode) => (
            <ColumnView
                ref={ref}
                items={items}
                selectionMode={mode}
                columns={[{ id: "note", title: "Note", renderCell: renderNote }]}
            />
        ),
    ],
    ["tree ListView", (ref, mode) => <ListView ref={ref} items={tree} selectionMode={mode} renderItem={renderNote} />],
    [
        "sectioned ListView",
        (ref, mode) => (
            <ListView
                ref={ref}
                sections={sections}
                selectionMode={mode}
                renderItem={renderNote}
                renderHeader={({ section }) => <GtkLabel label={section} />}
            />
        ),
    ],
];

const findLabel = (widget: Gtk.Widget | null): string | null => {
    if (widget === null || widget instanceof Gtk.Label) {
        return widget?.getLabel() ?? null;
    }

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const label = findLabel(child);

        if (label !== null) {
            return label;
        }
    }

    return null;
};

const getFocusedNote = (view: View): string | null => findLabel(view.getRoot()?.getFocus() ?? null);

const getSelectedPositions = (view: View): number[] => {
    const selection = view.getModel()?.getSelection() ?? null;

    return selection === null
        ? []
        : Array.from({ length: Number(selection.getSize()) }, (_, index) => selection.getNth(index));
};

const focusLastNote = async (draw: ViewDraw, mode?: Gtk.SelectionMode): Promise<View> => {
    const shown: { view: View | null } = { view: null };
    await render(
        <GtkScrolledWindow minContentHeight={200} maxContentHeight={200}>
            {draw((view) => {
                shown.view = view;
            }, mode)}
        </GtkScrolledWindow>,
    );
    const { view } = shown;

    if (view === null) {
        throw new TypeError("Expected the component to render its view");
    }

    await act(() => {
        if (view instanceof Gtk.ColumnView) {
            view.scrollTo(29, null, Gtk.ListScrollFlags.FOCUS, null);
        } else {
            view.scrollTo(29, Gtk.ListScrollFlags.FOCUS, null);
        }
    });
    await frames(view, 3);

    return view;
};

const pressUp = async (times: number, modifiers: string[] = []): Promise<void> => {
    const press = `${modifiers.map((key) => `{${key}>}`).join("")}{ArrowUp}${modifiers.map((key) => `{/${key}}`).join("")}`;

    for (let count = 0; count < times; count++) {
        await userEvent.keyboard(press);
    }
};

describe.skipIf(future.v3ControlledRestore)("arrow keys in a view without selection props", () => {
    it.each(views)("move the focus one row per press in a %s", async (_name, draw) => {
        const view = await focusLastNote(draw);

        await pressUp(3);

        expect(getFocusedNote(view)).toBe("note 26");
        expect(getSelectedPositions(view)).toEqual([]);
    });

    it.each([
        ["BROWSE", Gtk.SelectionMode.BROWSE],
        ["SINGLE", Gtk.SelectionMode.SINGLE],
        ["MULTIPLE", Gtk.SelectionMode.MULTIPLE],
        ["NONE", Gtk.SelectionMode.NONE],
    ])("move the focus one row per press with selectionMode %s", async (_name, mode) => {
        const view = await focusLastNote(drawList, mode);

        await pressUp(3);

        expect(getFocusedNote(view)).toBe("note 26");
        expect(getSelectedPositions(view)).toEqual([]);
    });

    it.each([
        ["Shift", ["Shift"]],
        ["Control", ["Control"]],
        ["Control and Shift", ["Control", "Shift"]],
    ])("move the focus one row per press with %s held", async (_name, modifiers) => {
        const view = await focusLastNote(drawList, Gtk.SelectionMode.MULTIPLE);

        await pressUp(3, modifiers);

        expect(getFocusedNote(view)).toBe("note 26");
        expect(getSelectedPositions(view)).toEqual([]);
    });
});

describe.runIf(future.v3ControlledRestore)("arrow keys in a view under future.v3ControlledRestore", () => {
    it.each(views)("select the focused row, then move the focus in a %s", async (_name, draw) => {
        const view = await focusLastNote(draw);

        await pressUp(3);

        expect(getFocusedNote(view)).toBe("note 27");
        expect(getSelectedPositions(view)).toEqual([27]);
    });
});
