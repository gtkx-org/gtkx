import type * as GObject from "@gtkx/gi/gobject";
import type * as WebKit from "@gtkx/gi/webkit";
import * as Gdk from "@gtkx/gi/gdk";
import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import * as Pango from "@gtkx/gi/pango";
import {
    AdwAboutWindow,
    AdwBanner,
    AdwInlineViewSwitcher,
    AdwPreferencesWindow,
    AdwTabPage,
    AdwTabView,
} from "@gtkx/jsx/adw";
import { GMenu, GMenuItem } from "@gtkx/jsx/gio";
import {
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkCellRendererPixbuf,
    GtkCellRendererText,
    GtkComboBox,
    GtkEntry,
    GtkFileChooserNative,
    GtkFileFilter,
    GtkFilterListModel,
    GtkImage,
    GtkLabel,
    GtkListView,
    GtkPageSetup,
    GtkPrintSettings,
    GtkScale,
    GtkStringFilter,
    GtkTextBuffer,
    GtkTextTag,
    GtkTextView,
    GtkTreeViewColumn,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { GtkSourcePrintCompositor } from "@gtkx/jsx/gtksource";
import { WebKitPrintOperation, WebKitWebView } from "@gtkx/jsx/webkit";
import { createPortal, rootElement } from "@gtkx/react";
import { getHandle, t } from "@gtkx/runtime/internal";
import { render } from "@gtkx/testing";
import { createRef, type ReactElement, type ReactNode } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type HostProps = Record<string, unknown> & { ref: (instance: GObject.Object | null) => void };
type Case = { prop: string; value: unknown; removed: unknown; host: (props: HostProps) => ReactNode };

const adjustment = new Gtk.Adjustment({ lower: 0, upper: 10, value: 4 });
const buffer = new Gtk.TextBuffer({ text: "Draft" });
const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, 16, 16);
const filter = new Gtk.FileFilter({ name: "Images" });
const expression = Gtk.PropertyExpression.new(Gtk.StringObject, null, "string");
const sourceBuffer = new GtkSource.Buffer({ text: "Draft" });
const keepRenderer = t.bind("libgobject-2.0.so.0", "g_object_ref", [t.object()], t.void);

const tabPage = ({ ref, ...props }: HostProps): ReactNode => (
    <AdwTabView>
        <AdwTabPage ref={ref} title="Inbox" {...props}>
            <GtkLabel label="Inbox" />
        </AdwTabPage>
    </AdwTabView>
);

const atRoot = (element: ReactNode): ReactNode => createPortal(element, rootElement);

const compositor = (props: HostProps): ReactNode =>
    atRoot(<GtkSourcePrintCompositor buffer={sourceBuffer} {...props} />);

const KEPT: { name: string; prop: string; value: unknown; host: (props: HostProps) => ReactNode }[] = [
    {
        name: "an AdwAboutWindow",
        prop: "title",
        value: "Board",
        host: (props) => atRoot(<AdwAboutWindow visible {...props} />),
    },
    {
        name: "an AdwPreferencesWindow",
        prop: "title",
        value: "Board",
        host: (props) => atRoot(<AdwPreferencesWindow visible {...props} />),
    },
    {
        name: "a GtkCellRendererPixbuf",
        prop: "pixbufExpanderOpen",
        value: pixbuf,
        host: (props) => atRoot(<GtkCellRendererPixbuf {...props} />),
    },
    {
        name: "a GtkCellRendererPixbuf",
        prop: "pixbufExpanderClosed",
        value: pixbuf,
        host: (props) => atRoot(<GtkCellRendererPixbuf {...props} />),
    },
    {
        name: "a GtkFileChooserNative",
        prop: "filter",
        value: filter,
        host: (props) => atRoot(<GtkFileChooserNative {...props} />),
    },
    {
        name: "a GtkStringFilter",
        prop: "expression",
        value: expression,
        host: (props) => atRoot(<GtkFilterListModel filter={<GtkStringFilter {...props} />} />),
    },
    { name: "a GtkSourcePrintCompositor", prop: "bodyFontName", value: "Sans 12", host: compositor },
    { name: "a GtkSourcePrintCompositor", prop: "headerFontName", value: "Sans 12", host: compositor },
    { name: "a GtkSourcePrintCompositor", prop: "footerFontName", value: "Sans 12", host: compositor },
    { name: "a GtkSourcePrintCompositor", prop: "lineNumbersFontName", value: "Sans 12", host: compositor },
];

const holdInstance = (): { held: { current: GObject.Object | null }; ref: HostProps["ref"] } => {
    const held: { current: GObject.Object | null } = { current: null };

    return {
        held,
        ref: (instance) => {
            held.current = instance;
        },
    };
};

const removeProp = async ({ prop, value, host }: Case): Promise<GObject.Object | null> => {
    const { held, ref } = holdInstance();
    const { rerender } = await render(host({ ref, [prop]: value }));
    expect(held.current).toHaveObjectProperty(prop, value);
    await rerender(host({ ref }));

    return held.current;
};

describe("removing a prop", () => {
    it.each<Case>([
        { prop: "label", value: "Save", removed: "", host: (props) => <GtkButton {...props} /> },
        {
            prop: "gicon",
            value: Gio.ThemedIcon.new("go-next-symbolic"),
            removed: null,
            host: (props) => <GtkImage {...props} />,
        },
        { prop: "icon", value: Gio.ThemedIcon.new("mail-unread-symbolic"), removed: null, host: tabPage },
        {
            prop: "paintable",
            value: Gdk.Paintable.newEmpty(16, 16),
            removed: null,
            host: (props) => <GtkImage {...props} />,
        },
        { prop: "name", value: "status", removed: "", host: (props) => <GtkLabel label="Ready" {...props} /> },
        {
            prop: "orientation",
            value: Gtk.Orientation.HORIZONTAL,
            removed: Gtk.Orientation.VERTICAL,
            host: (props) => <GtkListView {...props} />,
        },
    ])("gives $prop the default its property declares", async (testCase) => {
        expect(await removeProp(testCase)).toHaveObjectProperty(testCase.prop, testCase.removed);
    });

    it.each<Case>([
        {
            prop: "adjustment",
            value: adjustment,
            removed: adjustment,
            host: (props) => <GtkScale {...props} />,
        },
        { prop: "buffer", value: buffer, removed: buffer, host: (props) => <GtkTextView {...props} /> },
    ])("keeps the $prop its class fills with an object of its own", async (testCase) => {
        expect(await removeProp(testCase)).toHaveObjectProperty(testCase.prop, testCase.removed);
    });

    it("keeps a box laying out its children when its layoutManager is removed", async () => {
        const box = createRef<Gtk.Box>();
        const children = [<GtkLabel key="first" label="First" />, <GtkLabel key="second" label="Second" />];

        const { rerender } = await render(
            <GtkBox ref={box} layoutManager={new Gtk.BoxLayout()}>
                {children}
            </GtkBox>,
        );

        const laidOut = box.current?.measure(Gtk.Orientation.HORIZONTAL, -1);
        await rerender(<GtkBox ref={box}>{children}</GtkBox>);
        expect(box.current?.measure(Gtk.Orientation.HORIZONTAL, -1)).toEqual(laidOut);
    });

    it.each([
        { prop: "idColumn", read: (combo: Gtk.ComboBox) => combo.getIdColumn() },
        { prop: "entryTextColumn", read: (combo: Gtk.ComboBox) => combo.getEntryTextColumn() },
    ])("keeps a combo box's $prop when it is removed, as GTK refuses to unset it", async ({ prop, read }) => {
        const combo = createRef<Gtk.ComboBox>();
        const { rerender } = await render(<GtkComboBox ref={combo} {...{ [prop]: 1 }} />);

        const criticals = await collectCriticals(async () => {
            await rerender(<GtkComboBox ref={combo} />);
        });

        expect(criticals).toEqual([]);
        expect(combo.current === null ? undefined : read(combo.current)).toBe(1);
    });

    it.each(
        KEPT.flatMap((kept) => [
            { ...kept, change: "removed", given: {} },
            { ...kept, change: "set to null", given: { [kept.prop]: null } },
        ]),
    )("keeps the $prop of $name when it is $change", async ({ prop, value, host, given }) => {
        const { held, ref } = holdInstance();
        const { rerender } = await render(host({ ref, [prop]: value }));
        const before: unknown = held.current === null ? undefined : Reflect.get(held.current, prop);
        const criticals = await collectCriticals(() => rerender(host({ ref, ...given })));
        expect(criticals).toEqual([]);
        expect(before).not.toBeNull();
        expect(held.current).toHaveObjectProperty(prop, before);
    });

    it.each([
        { change: "removed", startupId: undefined },
        { change: "set to null", startupId: null },
    ])("keeps a window on screen when its startupId is $change", async ({ startupId }) => {
        const window = createRef<Gtk.Window>();

        const tree = (props: object, title: string): ReactNode =>
            atRoot(<GtkWindow ref={window} visible title={title} {...props} />);

        const { rerender } = await render(tree({ startupId: "board_TIME100" }, "Board"));
        const criticals = await collectCriticals(() => rerender(tree({ startupId }, "Archive")));
        expect(criticals).toEqual([]);
        expect(window.current?.getMapped()).toBe(true);
        expect(window.current?.getTitle()).toBe("Archive");
    });

    it.each([
        { prop: "actionGroup", change: "removed", value: new Gio.SimpleActionGroup(), next: undefined },
        { prop: "actionGroup", change: "set to null", value: new Gio.SimpleActionGroup(), next: null },
        { prop: "applicationId", change: "set to null", value: "org.gtkx.e2e.removed", next: null },
    ])("keeps the $prop of a running application when it is $change", async ({ prop, value, next }) => {
        const application = createRef<Gtk.Application>();

        const tree = (props: object, title: string): ReactNode => (
            <GtkApplication ref={application} flags={Gio.ApplicationFlags.NON_UNIQUE} {...props}>
                <GtkApplicationWindow title={title} />
            </GtkApplication>
        );

        const { rerender } = await render(tree({ [prop]: value }, "Board"), { container: rootElement });
        const applicationId = application.current?.getApplicationId();
        const criticals = await collectCriticals(() => rerender(tree({ [prop]: next }, "Archive")));
        expect(criticals).toEqual([]);
        expect(application.current?.getApplicationId()).toBe(applicationId);
        expect(application.current?.getWindows().map((window) => window.getTitle())).toEqual(["Archive"]);
    });

    it.each([
        { change: "removed", tabs: undefined },
        { change: "set to null", tabs: null },
    ])("keeps the tabs of a GtkTextTag when they are $change, without applying them", async ({ tabs }) => {
        const tag = createRef<Gtk.TextTag>();

        const tree = (props: object): ReactNode => (
            <GtkTextView
                buffer={
                    <GtkTextBuffer>
                        <GtkTextTag ref={tag} {...props}>
                            Name
                        </GtkTextTag>
                    </GtkTextBuffer>
                }
            />
        );

        const { rerender } = await render(tree({ tabs: Pango.TabArray.new(2, true) }));
        expect(tag.current?.tabsSet).toBe(true);
        const criticals = await collectCriticals(() => rerender(tree({ tabs })));
        expect(criticals).toEqual([]);
        expect(tag.current?.tabs?.getSize()).toBe(2);
        expect(tag.current?.tabsSet).toBe(false);
    });

    it.each([
        { change: "removed", language: undefined },
        { change: "set to null", language: null },
    ])("keeps the language of a GtkCellRendererText when it is $change, without applying it", async ({ language }) => {
        const cell = createRef<Gtk.CellRendererText>();
        const tree = (props: object): ReactNode => atRoot(<GtkCellRendererText ref={cell} {...props} />);
        const { rerender } = await render(tree({ language: "de" }));

        if (cell.current !== null) {
            keepRenderer(getHandle(cell.current));
        }

        expect(cell.current?.languageSet).toBe(true);
        const criticals = await collectCriticals(() => rerender(tree({ language })));
        expect(criticals).toEqual([]);
        expect(cell.current?.language).toBe("de");
        expect(cell.current?.languageSet).toBe(false);
    });

    it("keeps the settings of a WebKitPrintOperation when the elements that gave them are removed", async () => {
        const webView = createRef<WebKit.WebView>();
        await render(<WebKitWebView ref={webView} />);
        const operation = createRef<WebKit.PrintOperation>();
        const pageSetup = createRef<Gtk.PageSetup>();
        const printSettings = createRef<Gtk.PrintSettings>();

        const tree = (props: object): ReactNode =>
            atRoot(<WebKitPrintOperation ref={operation} webView={webView.current} {...props} />);

        const { rerender } = await render(
            tree({
                pageSetup: <GtkPageSetup ref={pageSetup} />,
                printSettings: <GtkPrintSettings ref={printSettings} />,
            }),
        );

        const given = { pageSetup: pageSetup.current, printSettings: printSettings.current };
        const criticals = await collectCriticals(() => rerender(tree({})));
        expect(criticals).toEqual([]);
        expect(operation.current?.pageSetup).toBe(given.pageSetup);
        expect(operation.current?.printSettings).toBe(given.printSettings);
    });

    it("keeps the filter of a GtkFileChooserNative when the element that gave it is removed", async () => {
        const chooser = createRef<Gtk.FileChooserNative>();
        const tree = (props: object): ReactNode => atRoot(<GtkFileChooserNative ref={chooser} {...props} />);
        const { rerender } = await render(tree({ filter: <GtkFileFilter name="Images" /> }));
        const given = chooser.current?.getFilter();
        const criticals = await collectCriticals(() => rerender(tree({})));
        expect(criticals).toEqual([]);
        expect(given?.getName()).toBe("Images");
        expect(chooser.current?.getFilter()).toBe(given);
    });

    it.each([
        { given: "a menu", extraMenu: (): Gio.Menu => new Gio.Menu() },
        {
            given: "an element",
            extraMenu: (): ReactElement => (
                <GMenu>
                    <GMenuItem label="Correct" action="win.correct" />
                </GMenu>
            ),
        },
    ])("empties the extraMenu of a GtkEntry when $given is removed", async ({ extraMenu }) => {
        const entry = createRef<Gtk.Entry>();
        const { rerender } = await render(<GtkEntry ref={entry} extraMenu={extraMenu()} />);
        const given = entry.current?.getExtraMenu();
        const criticals = await collectCriticals(() => rerender(<GtkEntry ref={entry} />));
        expect(criticals).toEqual([]);
        expect(entry.current?.getExtraMenu()).not.toBe(given);
        expect(entry.current?.getExtraMenu()?.getNItems()).toBe(0);
    });

    it("lays out a label without its tabs when they are removed", async () => {
        const label = createRef<Gtk.Label>();
        const text = "Name\tSize";
        const measureWidth = (): number | undefined => label.current?.measure(Gtk.Orientation.HORIZONTAL, -1)[0];
        const { rerender } = await render(<GtkLabel ref={label} label={text} />);
        const plain = measureWidth();
        const tabs = Pango.TabArray.new(1, true);
        tabs.setTab(0, Pango.TabAlign.LEFT, 400);
        await rerender(<GtkLabel ref={label} label={text} tabs={tabs} />);
        expect(measureWidth()).not.toBe(plain);
        const criticals = await collectCriticals(() => rerender(<GtkLabel ref={label} label={text} />));
        expect(criticals).toEqual([]);
        expect(measureWidth()).toBe(plain);
    });

    it.each([
        { given: "a widget", widget: (): unknown => Gtk.Image.newFromIconName("go-next-symbolic") },
        { given: "an element", widget: (): unknown => <GtkImage iconName="go-next-symbolic" /> },
    ])("takes the widget of a GtkTreeViewColumn out of its header when $given is removed", async ({ widget }) => {
        const column = createRef<Gtk.TreeViewColumn>();
        const tree = (props: object): ReactNode => atRoot(<GtkTreeViewColumn ref={column} title="Name" {...props} />);
        const { rerender } = await render(tree({ widget: widget() }));
        const given = column.current?.getWidget();
        expect(given?.getParent()).not.toBeNull();
        const criticals = await collectCriticals(() => rerender(tree({})));
        expect(criticals).toEqual([]);
        expect(column.current?.getWidget()).toBeNull();
        expect(given?.getParent()).toBeNull();
    });
});

describe.runIf(future.v3UseGlitter)("removing a prop whose default GTK or a library declared wrong", () => {
    it.each<Case>([
        { prop: "useMarkup", value: true, removed: false, host: (props) => <AdwBanner {...props} /> },
        { prop: "canShrink", value: false, removed: true, host: (props) => <AdwInlineViewSwitcher {...props} /> },
        { prop: "printLineNumbers", value: 5, removed: 0, host: compositor },
    ])("gives $prop the value of a new object", async (removal) => {
        await expect(removeProp(removal)).resolves.toHaveObjectProperty(removal.prop, removal.removed);
    });
});
