import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkDropTarget,
    GtkEntry,
    GtkIconView,
    GtkLabel,
    GtkSearchEntry,
    GtkTextView,
    GtkTreeView,
} from "@gtkx/jsx/gtk";
import { isNativeHandleAlive, type NativeHandle, resolveType } from "@gtkx/runtime/internal";
import { render, screen, userEvent } from "@gtkx/testing";
import { expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type PageProps = { source: ReactNode; other?: ReactNode };

const { COPY, MOVE } = Gdk.DragAction;
const TREE_ROW_DATA = resolveType("libgtk-4.so.1", "gtk_tree_row_data_get_type");
const TEXT = "Milk, bread, eggs, butter, apples, onions, rice and a bottle of olive oil. ".repeat(10);

const fillTextView = (view: Gtk.TextView | null): void => {
    view?.getBuffer().setText(TEXT, -1);
};

const createRows = (): Gtk.ListStore => {
    const text = new GObject.Value();
    text.init(GObject.TYPE_STRING);
    text.setString("Milk");
    const rows = Gtk.ListStore.new([GObject.TYPE_STRING]);
    rows.setValue(rows.append(), 0, text);

    return rows;
};

const addCell = (layout: Gtk.IconView | Gtk.TreeViewColumn): void => {
    const cell = new Gtk.CellRendererText({ width: 200, height: 200 });
    layout.packStart(cell, true);
    layout.addAttribute(cell, "text", 0);
};

const enableDrags = (view: Gtk.IconView | Gtk.TreeView): void => {
    const formats = Gdk.ContentFormats.newForGtype(TREE_ROW_DATA);
    view.enableModelDragSource(Gdk.ModifierType.BUTTON1_MASK, formats, COPY | MOVE);
    view.enableModelDragDest(formats, COPY | MOVE);
};

const setUpTree = (view: Gtk.TreeView | null): void => {
    if (view === null) {
        return;
    }

    const column = new Gtk.TreeViewColumn();
    addCell(column);
    view.appendColumn(column);
    enableDrags(view);
};

const setUpIcons = (view: Gtk.IconView | null): void => {
    if (view === null) {
        return;
    }

    addCell(view);
    enableDrags(view);
};

const TreeView = (): ReactNode => <GtkTreeView ref={setUpTree} model={createRows()} headersVisible={false} />;
const IconView = (): ReactNode => <GtkIconView ref={setUpIcons} model={createRows()} />;

const Page = ({ source, other }: PageProps): ReactNode => (
    <GtkBox widthRequest={600} heightRequest={300}>
        <GtkLabel
            widthRequest={100}
            controllers={
                <GtkDropTarget types={[GObject.TYPE_STRING, TREE_ROW_DATA]} actions={MOVE} onDrop={() => true} />
            }
        >
            Trash
        </GtkLabel>
        <GtkBox name="Other" valign={Gtk.Align.START}>
            {other}
        </GtkBox>
        <GtkBox name="Source" valign={Gtk.Align.START}>
            {source}
        </GtkBox>
    </GtkBox>
);

const getWidget = (name: string): Gtk.Widget => {
    const widget = screen.getByName(name).getFirstChild();

    if (widget === null) {
        throw new Error(`Expected a widget in ${name}`);
    }

    return widget;
};

const witnessPart = (widget: Gtk.Widget): NativeHandle =>
    finalizationWitness(
        widget instanceof Gtk.Entry || widget instanceof Gtk.SearchEntry ? (widget.getDelegate() ?? widget) : widget,
    );

const selectText = (widget: Gtk.Widget): void => {
    if (widget instanceof Gtk.TextView) {
        const buffer = widget.getBuffer();
        buffer.selectRange(buffer.getStartIter(), buffer.getEndIter());
    } else if (widget instanceof Gtk.Entry || widget instanceof Gtk.SearchEntry) {
        widget.selectRegion(0, -1);
    }
};

it.each([
    ["entry", <GtkEntry text={TEXT} />],
    ["search entry", <GtkSearchEntry text={TEXT} />],
    ["text view", <GtkTextView ref={fillTextView} wrapMode={Gtk.WrapMode.CHAR} widthRequest={200} />],
    ["tree view", <TreeView />],
    ["icon view", <IconView />],
])("keeps a removed %s until the drag from it has ended", async (_name, source) => {
    const criticals = await collectCriticals(async () => {
        const { rerender } = await render(<Page source={source} />);
        selectText(getWidget("Source"));
        const widget = witnessPart(getWidget("Source"));

        await userEvent.dragAndDrop(screen.getByName("Source"), screen.getByText("Trash"), undefined, {
            whileOver: async () => {
                await rerender(<Page source={null} />);
                await gcUntil(() => !isNativeHandleAlive(widget), 10);
                expect(isNativeHandleAlive(widget)).toBe(true);
            },
        });

        await gcUntil(() => !isNativeHandleAlive(widget));
        expect(isNativeHandleAlive(widget)).toBe(false);
    });

    expect(criticals).toEqual([]);
});

it("releases a removed entry while another widget is dragged", async () => {
    const { rerender } = await render(<Page source={<TreeView />} other={<GtkEntry />} />);
    const entry = witnessPart(getWidget("Other"));

    await userEvent.dragAndDrop(screen.getByName("Source"), screen.getByText("Trash"), undefined, {
        whileOver: async () => {
            await rerender(<Page source={<TreeView />} />);
            await gcUntil(() => !isNativeHandleAlive(entry));
            expect(isNativeHandleAlive(entry)).toBe(false);
        },
    });
});

it.each([
    ["tree view", <TreeView />],
    ["icon view", <IconView />],
])("keeps a removed %s until the row dragged over it is dropped", async (_name, view) => {
    const criticals = await collectCriticals(async () => {
        const { rerender } = await render(<Page source={<TreeView />} other={view} />);
        const widget = witnessPart(getWidget("Other"));

        await userEvent.dragAndDrop(screen.getByName("Source"), screen.getByName("Other"), undefined, {
            whileOver: async (drag) => {
                await rerender(<Page source={<TreeView />} />);
                await gcUntil(() => !isNativeHandleAlive(widget), 10);
                expect(isNativeHandleAlive(widget)).toBe(true);
                await drag.moveTo(screen.getByText("Trash"));
            },
        });

        await gcUntil(() => !isNativeHandleAlive(widget));
        expect(isNativeHandleAlive(widget)).toBe(false);
    });

    expect(criticals).toEqual([]);
});
