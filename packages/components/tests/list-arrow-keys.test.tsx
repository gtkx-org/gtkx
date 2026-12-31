import type { ListItem, ListSection } from "@gtkx/components";
import { ColumnView, GridView, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { act, render, userEvent } from "@gtkx/testing";
import { type ReactNode, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

type SelectionPropsUnderTest = {
    selectionMode?: Gtk.SelectionMode;
    selectedIds?: string[];
    onSelectionChanged?: (ids: string[]) => void;
};

type ViewDraw = (ref: (view: View | null) => void, props?: SelectionPropsUnderTest) => ReactNode;

type RefusingListProps = SelectionPropsUnderTest & {
    draw: ViewDraw;
    setView: (view: View | null) => void;
    canSelect: (id: string) => boolean;
};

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
const drawList: ViewDraw = (ref, props) => <ListView ref={ref} items={items} renderItem={renderNote} {...props} />;

const views: [string, ViewDraw][] = [
    ["ListView", drawList],
    [
        "GridView",
        (ref, props) => <GridView ref={ref} items={items} maxColumns={1} renderItem={renderNote} {...props} />,
    ],
    [
        "ColumnView",
        (ref, props) => (
            <ColumnView
                ref={ref}
                items={items}
                columns={[{ id: "note", title: "Note", renderCell: renderNote }]}
                {...props}
            />
        ),
    ],
    ["tree ListView", (ref, props) => <ListView ref={ref} items={tree} renderItem={renderNote} {...props} />],
    [
        "sectioned ListView",
        (ref, props) => (
            <ListView
                ref={ref}
                sections={sections}
                renderItem={renderNote}
                renderHeader={({ section }) => <GtkLabel label={section} />}
                {...props}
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

const focusLastNote = async (draw: ViewDraw, props?: SelectionPropsUnderTest): Promise<View> => {
    const shown: { view: View | null } = { view: null };

    await render(
        <GtkScrolledWindow minContentHeight={200} maxContentHeight={200}>
            {draw((view) => {
                shown.view = view;
            }, props)}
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

const RefusingList = ({ draw, setView, canSelect, ...props }: RefusingListProps): ReactNode => {
    const [selectedIds, setSelectedIds] = useState(props.selectedIds ?? []);

    const onSelectionChanged = (next: string[]): void => {
        if (next.every(canSelect)) {
            setSelectedIds(next);
        }
    };

    return draw(setView, { ...props, selectedIds, onSelectionChanged });
};

const refusing =
    (draw: ViewDraw, canSelect: (id: string) => boolean): ViewDraw =>
    (ref, props) => <RefusingList {...props} draw={draw} setView={ref} canSelect={canSelect} />;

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
        const view = await focusLastNote(drawList, { selectionMode: mode });
        await pressUp(3);
        expect(getFocusedNote(view)).toBe("note 26");
        expect(getSelectedPositions(view)).toEqual([]);
    });

    it.each([
        ["Shift", ["Shift"]],
        ["Control", ["Control"]],
        ["Control and Shift", ["Control", "Shift"]],
    ])("move the focus one row per press with %s held", async (_name, modifiers) => {
        const view = await focusLastNote(drawList, { selectionMode: Gtk.SelectionMode.MULTIPLE });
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

describe.runIf(future.v3ControlledRestore)("arrow keys in a view whose app refuses a selection", () => {
    it.each(views)("move the focus past every row a %s refuses", async (_name, draw) => {
        const canSelect = (id: string): boolean => Number(id) % 3 !== 0;
        const view = await focusLastNote(refusing(draw, canSelect), { selectedIds: ["29"] });
        await pressUp(2);
        expect(getFocusedNote(view)).toBe("note 27");
        expect(getSelectedPositions(view)).toEqual([28]);
        await pressUp(1);
        expect(getFocusedNote(view)).toBe("note 26");
        expect(getSelectedPositions(view)).toEqual([26]);
    });

    it.each([
        ["SINGLE", Gtk.SelectionMode.SINGLE],
        ["MULTIPLE", Gtk.SelectionMode.MULTIPLE],
    ])("move the focus one row per press when it refuses them all with selectionMode %s", async (_name, mode) => {
        const draw = refusing(drawList, () => false);
        const view = await focusLastNote(draw, { selectionMode: mode, selectedIds: ["0"] });
        await pressUp(3);
        expect(getFocusedNote(view)).toBe("note 26");
        expect(getSelectedPositions(view)).toEqual([0]);
    });

    it("select the focused row before they move on when it accepts that row", async () => {
        const view = await focusLastNote(
            refusing(drawList, () => true),
            { selectedIds: [] },
        );

        await pressUp(1);
        expect(getFocusedNote(view)).toBe("note 29");
        expect(getSelectedPositions(view)).toEqual([29]);
        await pressUp(1);
        expect(getFocusedNote(view)).toBe("note 28");
        expect(getSelectedPositions(view)).toEqual([28]);
    });
});
