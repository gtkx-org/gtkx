import { ColumnView, GridView, type ListItem, type ListSection, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkEntry, GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { act, render } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject } from "react";
import { describe, expect, it, vi } from "vitest";
import { frames } from "./helpers/frames.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

type SelectionPropsUnderTest = {
    selectionMode?: Gtk.SelectionMode;
    selectedIds?: string[];
    defaultSelectedIds?: string[];
    onSelectionChanged?: (ids: string[]) => void;
};

type ViewDraw = (ref: (view: View | null) => void, props: SelectionPropsUnderTest) => ReactNode;
type NotesProps = SelectionPropsUnderTest & { visible?: boolean };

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
        (ref, props) => (
            <GridView ref={ref} items={items} minColumns={3} maxColumns={3} renderItem={renderNote} {...props} />
        ),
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

const Notes = ({
    draw,
    setView,
    entryRef,
    visible = true,
    ...props
}: NotesProps & {
    draw: ViewDraw;
    setView: (view: View | null) => void;
    entryRef: RefObject<Gtk.Entry | null>;
}): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <GtkEntry ref={entryRef} />
        <GtkScrolledWindow visible={visible} minContentHeight={200} maxContentHeight={200} minContentWidth={300}>
            {draw(setView, props)}
        </GtkScrolledWindow>
    </GtkBox>
);

const findFirstLabel = (widget: Gtk.Widget): string | null => {
    if (widget instanceof Gtk.Label) {
        return widget.getLabel();
    }

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const label = findFirstLabel(child);

        if (label !== null) {
            return label;
        }
    }

    return null;
};

const getFocusedText = (view: View): string | null => {
    let row = view.getRoot()?.getFocus() ?? null;

    while (row !== null && !(row.getParent() instanceof Gtk.ListBase)) {
        row = row.getParent();
    }

    return row === null ? null : findFirstLabel(row);
};

const getSelectedPositions = (view: View): number[] => {
    const selection = view.getModel()?.getSelection() ?? null;

    return selection === null
        ? []
        : Array.from({ length: Number(selection.getSize()) }, (_, index) => selection.getNth(index));
};

const mounted = <T,>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("Expected the widget to be mounted");
    }

    return ref.current;
};

const getAdjustment = (view: View): Gtk.Adjustment => {
    const adjustment = view.getVadjustment();

    if (adjustment === null) {
        throw new Error("Expected the view to scroll");
    }

    return adjustment;
};

const renderFocused = async (draw: ViewDraw, position: number, props: SelectionPropsUnderTest) => {
    const shown: { view: View | null } = { view: null };

    const setView = (view: View | null): void => {
        shown.view = view;
    };

    const entryRef = createRef<Gtk.Entry>();
    const { rerender } = await render(<Notes draw={draw} setView={setView} entryRef={entryRef} {...props} />);
    const { view } = shown;

    if (view === null) {
        throw new Error("Expected the view to be mounted");
    }

    await frames(view, 3);

    await act(() => {
        if (view instanceof Gtk.ColumnView) {
            view.scrollTo(position, null, Gtk.ListScrollFlags.FOCUS, null);
        } else {
            view.scrollTo(position, Gtk.ListScrollFlags.FOCUS, null);
        }

        view.grabFocus();
    });

    await frames(view, 3);
    const adjustment = getAdjustment(view);

    await act(() => {
        adjustment.setValue(adjustment.getValue() + 60);
    });

    await frames(view, 3);
    const entry = mounted(entryRef);

    return {
        view,
        entry,
        adjustment,
        change: async (next: NotesProps) => {
            await rerender(<Notes draw={draw} setView={setView} entryRef={entryRef} {...next} />);
            await frames(entry, 5);
        },
    };
};

describe("a view whose selectionMode changes", () => {
    it.each(views)("keeps the scroll position and the focused row of a %s", async (_name, draw) => {
        const { view, adjustment, change } = await renderFocused(draw, 15, {
            selectionMode: Gtk.SelectionMode.SINGLE,
            defaultSelectedIds: [],
        });

        const value = adjustment.getValue();
        expect(getFocusedText(view)).toBe("note 15");

        for (const selectionMode of [Gtk.SelectionMode.MULTIPLE, Gtk.SelectionMode.NONE, Gtk.SelectionMode.SINGLE]) {
            await change({ selectionMode, defaultSelectedIds: [] });
            expect(adjustment.getValue()).toBe(value);
            expect(getFocusedText(view)).toBe("note 15");
        }
    });

    it("keeps the focus on a row the user scrolled out of view", async () => {
        const { view, adjustment, change } = await renderFocused(drawList, 29, { defaultSelectedIds: [] });

        await act(() => {
            adjustment.setValue(0);
        });

        await frames(view, 3);
        await change({ selectionMode: Gtk.SelectionMode.MULTIPLE, defaultSelectedIds: [] });
        expect(adjustment.getValue()).toBe(0);
        expect(getFocusedText(view)).toBe("note 29");
    });

    it("keeps the scroll position and leaves the focus outside the view where it is", async () => {
        const { view, entry, adjustment, change } = await renderFocused(drawList, 15, { defaultSelectedIds: [] });

        await act(() => {
            entry.grabFocus();
        });

        const value = adjustment.getValue();
        await change({ selectionMode: Gtk.SelectionMode.MULTIPLE, defaultSelectedIds: [] });
        expect(adjustment.getValue()).toBe(value);
        expect(entry.getStateFlags() & Gtk.StateFlags.FOCUS_WITHIN).toBe(Gtk.StateFlags.FOCUS_WITHIN);
        expect(getFocusedText(view)).toBeNull();
    });

    it("keeps the scroll position of a view whose mode changes while it is hidden", async () => {
        const { view, adjustment, change } = await renderFocused(drawList, 15, { defaultSelectedIds: [] });
        const value = adjustment.getValue();
        await change({ defaultSelectedIds: [], visible: false });
        await change({ selectionMode: Gtk.SelectionMode.MULTIPLE, defaultSelectedIds: [], visible: false });
        expect(view.getMapped()).toBe(false);
        await change({ selectionMode: Gtk.SelectionMode.MULTIPLE, defaultSelectedIds: [] });
        expect(adjustment.getValue()).toBe(value);
    });

    it("keeps the selection when SINGLE becomes MULTIPLE, and the first selected row when MULTIPLE becomes SINGLE", async () => {
        const onSelectionChanged = vi.fn();

        const { view, adjustment, change } = await renderFocused(drawList, 15, {
            selectionMode: Gtk.SelectionMode.MULTIPLE,
            defaultSelectedIds: ["14", "12"],
            onSelectionChanged,
        });

        const value = adjustment.getValue();
        expect(getSelectedPositions(view)).toEqual([12, 14]);
        await change({ selectionMode: Gtk.SelectionMode.SINGLE, onSelectionChanged });
        expect(getSelectedPositions(view)).toEqual([12]);
        expect(onSelectionChanged).toHaveBeenCalledExactlyOnceWith(["12"]);
        expect(adjustment.getValue()).toBe(value);
        expect(getFocusedText(view)).toBe("note 15");
        await change({ selectionMode: Gtk.SelectionMode.MULTIPLE, onSelectionChanged });
        expect(getSelectedPositions(view)).toEqual([12]);
        expect(onSelectionChanged).toHaveBeenCalledOnce();
        expect(adjustment.getValue()).toBe(value);
        expect(getFocusedText(view)).toBe("note 15");
    });

    it.each(views)(
        "selects the selectedIds a %s is given with the new mode, reporting nothing",
        async (_name, draw) => {
            const onSelectionChanged = vi.fn();

            const { view, change } = await renderFocused(draw, 15, {
                selectionMode: Gtk.SelectionMode.NONE,
                selectedIds: [],
                onSelectionChanged,
            });

            await change({ selectionMode: Gtk.SelectionMode.MULTIPLE, selectedIds: ["12", "14"], onSelectionChanged });
            expect(getSelectedPositions(view)).toEqual([12, 14]);
            await change({ selectionMode: Gtk.SelectionMode.SINGLE, selectedIds: ["13"], onSelectionChanged });
            expect(getSelectedPositions(view)).toEqual([13]);
            await change({ selectionMode: Gtk.SelectionMode.MULTIPLE, selectedIds: ["13", "15"], onSelectionChanged });
            expect(getSelectedPositions(view)).toEqual([13, 15]);
            await change({ selectionMode: Gtk.SelectionMode.NONE, selectedIds: [], onSelectionChanged });
            expect(getSelectedPositions(view)).toEqual([]);
            expect(onSelectionChanged).not.toHaveBeenCalled();
        },
    );

    it("keeps its place when a list without selection props gets an onSelectionChanged handler", async () => {
        const onSelectionChanged = vi.fn();
        const { view, adjustment, change } = await renderFocused(drawList, 15, {});
        const value = adjustment.getValue();
        await change({ onSelectionChanged });
        expect(adjustment.getValue()).toBe(value);
        expect(getFocusedText(view)).toBe("note 15");
        expect(onSelectionChanged).not.toHaveBeenCalled();
    });
});
