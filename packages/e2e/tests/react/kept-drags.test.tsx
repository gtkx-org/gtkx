import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkDropTarget,
    GtkEntry,
    GtkFileChooserWidget,
    GtkIconView,
    GtkLabel,
    GtkSearchEntry,
    GtkTextView,
    GtkTreeView,
} from "@gtkx/jsx/gtk";
import { isNativeHandleAlive, type NativeHandle, resolveType } from "@gtkx/runtime/internal";
import { render, screen, userEvent } from "@gtkx/testing";
import { afterAll, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type PageProps = { source: ReactNode; other?: ReactNode; onDrop?: (value: GObject.Value) => boolean };

type Removal = {
    dragged: Gtk.Widget;
    over: Gtk.Widget;
    kept: NativeHandle;
    remove: () => Promise<void>;
};

type RowContent = Gdk.ContentProvider | null;

const configFolder = await vi.hoisted(async () => {
    const { mkdirSync, mkdtempDisposableSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const folder = mkdtempDisposableSync(join(tmpdir(), "gtkx-kept-drags-"));
    mkdirSync(join(folder.path, "gtk-3.0"));
    writeFileSync(join(folder.path, "gtk-3.0", "bookmarks"), `file://${folder.path} Recipes`);
    process.env.XDG_CONFIG_HOME = folder.path;

    return folder;
});

const { MOVE } = Gdk.DragAction;
const TREE_ROW_DATA = resolveType("libgtk-4.so.1", "gtk_tree_row_data_get_type");
const TEXT = "Milk, bread, eggs, butter, apples, onions, rice and a bottle of olive oil. ".repeat(10);

const createRows = (): Gtk.ListStore => {
    const rows = Gtk.ListStore.new([GObject.TYPE_STRING]);
    rows.append();

    return rows;
};

const addCell = (layout: Gtk.IconView | Gtk.TreeViewColumn): void => {
    layout.packStart(new Gtk.CellRendererText({ width: 200, height: 200 }), true);
};

const enableDrags = (view: Gtk.IconView | Gtk.TreeView): void => {
    const formats = Gdk.ContentFormats.newForGtype(TREE_ROW_DATA);
    view.enableModelDragSource(Gdk.ModifierType.BUTTON1_MASK, formats, MOVE);
    view.enableModelDragDest(formats, MOVE);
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

const fillTextView = (view: Gtk.TextView | null): void => {
    view?.getBuffer().setText(TEXT, -1);
};

const TreeView = (): ReactNode => <GtkTreeView ref={setUpTree} model={createRows()} headersVisible={false} />;
const IconView = (): ReactNode => <GtkIconView ref={setUpIcons} model={createRows()} />;

const Page = ({ source, other, onDrop = () => true }: PageProps): ReactNode => (
    <GtkBox widthRequest={600} heightRequest={300}>
        <GtkLabel
            widthRequest={100}
            controllers={<GtkDropTarget types={[GObject.TYPE_STRING, TREE_ROW_DATA]} actions={MOVE} onDrop={onDrop} />}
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

const witnessChild = (name: string): NativeHandle => {
    const widget = screen.getByName(name).getFirstChild();

    if (widget instanceof Gtk.TextView) {
        const buffer = widget.getBuffer();
        buffer.selectRange(buffer.getStartIter(), buffer.getEndIter());
    }

    const editable = widget instanceof Gtk.Entry || widget instanceof Gtk.SearchEntry ? widget.getDelegate() : null;
    editable?.selectRegion(0, -1);
    const witnessed = editable ?? widget;

    if (!(witnessed instanceof Gtk.Widget)) {
        throw new TypeError(`Expected a widget in ${name}`);
    }

    return finalizationWitness(witnessed);
};

const witnessSidebar = (bookmark: Gtk.Widget): NativeHandle => {
    const sidebar = bookmark.getAncestor(GObject.typeFromName("GtkPlacesSidebar"));

    if (sidebar === null) {
        throw new Error("Expected a bookmark in a sidebar");
    }

    return finalizationWitness(sidebar);
};

const offerRow = (source: Gtk.DragSource, createContent: (rows: Gtk.ListStore) => RowContent): NativeHandle => {
    const rows = createRows();
    source.setContent(createContent(rows));

    return finalizationWitness(rows);
};

const countOfferedRows = (source: Gtk.DragSource): number | undefined => {
    const value = new GObject.Value();
    value.init(TREE_ROW_DATA);
    source.getContent()?.getValue(value);
    const [, model] = Gtk.treeGetRowDragData(value);

    return model?.iterNChildren(null);
};

const expectKeptUntilDrop = async (start: () => Promise<Removal>): Promise<void> => {
    const criticals = await collectCriticals(async () => {
        const { dragged, over, kept, remove } = await start();

        await userEvent.dragAndDrop(dragged, over, undefined, {
            whileOver: async (drag) => {
                await remove();
                await gcUntil(() => !isNativeHandleAlive(kept), 10);
                expect(isNativeHandleAlive(kept)).toBe(true);
                await drag.moveTo(screen.getByText("Trash"));
            },
        });

        await gcUntil(() => !isNativeHandleAlive(kept));
        expect(isNativeHandleAlive(kept)).toBe(false);
    });

    expect(criticals).toEqual([]);
};

afterAll(() => {
    configFolder.remove();
});

it.each([
    ["entry", <GtkEntry text={TEXT} />],
    ["search entry", <GtkSearchEntry text={TEXT} />],
    ["text view", <GtkTextView ref={fillTextView} wrapMode={Gtk.WrapMode.CHAR} widthRequest={200} />],
    ["tree view", <TreeView />],
    ["icon view", <IconView />],
])("keeps a removed %s until the drag from it has ended", async (_name, source) => {
    await expectKeptUntilDrop(async () => {
        const { rerender } = await render(<Page source={source} />);

        return {
            dragged: screen.getByName("Source"),
            over: screen.getByText("Trash"),
            kept: witnessChild("Source"),
            remove: () => rerender(<Page source={null} />),
        };
    });
});

it("keeps the sidebar of a removed file chooser until the drag of a bookmark has ended", async () => {
    await expectKeptUntilDrop(async () => {
        const { rerender } = await render(<Page source={<GtkFileChooserWidget />} />);
        const bookmark = await screen.findByText("Recipes");

        return {
            dragged: bookmark,
            over: screen.getByText("Trash"),
            kept: witnessSidebar(bookmark),
            remove: () => rerender(<Page source={null} />),
        };
    });
});

it.each([
    ["tree view", <TreeView />],
    ["icon view", <IconView />],
])("keeps a removed %s until the row dragged over it is dropped", async (_name, view) => {
    await expectKeptUntilDrop(async () => {
        const { rerender } = await render(<Page source={<TreeView />} other={view} />);

        return {
            dragged: screen.getByName("Source"),
            over: screen.getByName("Other"),
            kept: witnessChild("Other"),
            remove: () => rerender(<Page source={<TreeView />} />),
        };
    });
});

it("gives the model of a dropped row after its tree view is removed", async () => {
    const rowCounts: (number | undefined)[] = [];

    const countRows = (value: GObject.Value): boolean => {
        const [, model] = Gtk.treeGetRowDragData(value);
        rowCounts.push(model?.iterNChildren(null));

        return true;
    };

    const { rerender } = await render(<Page source={null} />);
    await rerender(<Page source={<TreeView />} onDrop={countRows} />);
    const view = witnessChild("Source");

    await userEvent.dragAndDrop(screen.getByName("Source"), screen.getByText("Trash"), undefined, {
        whileOver: async () => {
            await rerender(<Page source={null} onDrop={countRows} />);
            await rerender(<Page source={null} onDrop={countRows} />);
            await gcUntil(() => !isNativeHandleAlive(view), 10);
        },
    });

    expect(rowCounts).toEqual([1]);
});

it.each([
    ["treeCreateRowDragContent", (rows) => Gtk.treeCreateRowDragContent(rows, Gtk.TreePath.newFirst())],
    ["dragDataGet", (rows) => rows.dragDataGet(Gtk.TreePath.newFirst())],
] satisfies [string, (rows: Gtk.ListStore) => RowContent][])(
    "keeps the model of a row as long as its content from %s",
    async (_name, createContent) => {
        const source = new Gtk.DragSource();
        const model = offerRow(source, createContent);
        await gcUntil(() => !isNativeHandleAlive(model), 10);
        expect(isNativeHandleAlive(model)).toBe(true);
        expect(countOfferedRows(source)).toBe(1);

        source.setContent(null);
        await gcUntil(() => !isNativeHandleAlive(model));
        expect(isNativeHandleAlive(model)).toBe(false);
    },
);

it("releases a removed entry while another widget is dragged", async () => {
    const { rerender } = await render(<Page source={<TreeView />} other={<GtkEntry />} />);
    const entry = witnessChild("Other");

    await userEvent.dragAndDrop(screen.getByName("Source"), screen.getByText("Trash"), undefined, {
        whileOver: async () => {
            await rerender(<Page source={<TreeView />} />);
            await gcUntil(() => !isNativeHandleAlive(entry));
            expect(isNativeHandleAlive(entry)).toBe(false);
        },
    });
});
