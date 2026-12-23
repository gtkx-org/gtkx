import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkColumnView,
    GtkColumnViewColumn,
    GtkGridView,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkSignalListItemFactory,
    GtkStringList,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { useAfterLayout } from "@gtkx/react";
import { render, screen, waitFor } from "@gtkx/testing";
import { type ReactNode, useState } from "react";
import { describe, expect, it } from "vitest";

type ScrollableView = Gtk.ColumnView | Gtk.GridView | Gtk.ListView;
type View = (props: { viewRef: (view: ScrollableView | null) => void }) => ReactNode;

const ROW = 200;
const rows = Array.from({ length: 400 }, (_, index) => `Row ${String(index)}`);

const model = <GtkNoSelection model={<GtkStringList strings={rows} />} />;

const factory = (
    <GtkSignalListItemFactory
        onSetup={(item) => {
            if (item instanceof Gtk.ListItem) {
                item.setChild(new Gtk.Label());
            }
        }}
        onBind={(item) => {
            const child = item instanceof Gtk.ListItem ? item.getChild() : null;
            const row = item instanceof Gtk.ListItem ? item.getItem() : null;

            if (child instanceof Gtk.Label && row instanceof Gtk.StringObject) {
                child.setLabel(row.getString());
            }
        }}
    />
);

const views: [string, View][] = [
    ["GtkListView", ({ viewRef }) => <GtkListView ref={viewRef} model={model} factory={factory} />],
    ["GtkGridView", ({ viewRef }) => <GtkGridView ref={viewRef} model={model} factory={factory} maxColumns={1} />],
    [
        "GtkColumnView",
        ({ viewRef }) => (
            <GtkColumnView ref={viewRef} model={model}>
                <GtkColumnViewColumn title="Row" factory={factory} />
            </GtkColumnView>
        ),
    ],
];

const scrollToRow = (view: ScrollableView): void => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(ROW, null, Gtk.ListScrollFlags.NONE, null);
    } else {
        view.scrollTo(ROW, Gtk.ListScrollFlags.NONE, null);
    }
};

/** Runs `action` in the given layout pass from now on, all of them within one frame. */
const inLayoutPass = (view: ScrollableView, pass: number, action: () => void): void => {
    if (pass === 0) {
        action();
    } else {
        view.getNative()
            ?.getSurface()
            ?.once("layout", () => {
                inLayoutPass(view, pass - 1, action);
            })
            .requestLayout();
    }
};

const OpenedAtRow = ({ View, pass }: { View: View; pass: number }): ReactNode => {
    const [view, setView] = useState<ScrollableView | null>(null);
    useAfterLayout(view, (shown) => {
        inLayoutPass(shown, pass - 1, () => {
            scrollToRow(shown);
        });
    });

    return (
        <GtkWindow defaultWidth={300} defaultHeight={300}>
            <GtkScrolledWindow name="rows">
                <View viewRef={setView} />
            </GtkScrolledWindow>
        </GtkWindow>
    );
};

describe.each(views)("%s", (_name, View) => {
    it.each([1, 2, 3])("opens at the row the app scrolls to in layout pass %i of its first frame", async (pass) => {
        await render(<OpenedAtRow View={View} pass={pass} />);

        await waitFor(() => {
            expect(screen.getByText(`Row ${String(ROW)}`)).toBeVisible();
        });

        expect(screen.getByName("rows", { as: Gtk.ScrolledWindow }).getVadjustment().getValue()).toBeGreaterThan(0);
    });
});
