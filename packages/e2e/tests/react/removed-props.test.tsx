import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwTabPage, AdwTabView } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkComboBox, GtkImage, GtkLabel, GtkListView, GtkScale, GtkTextView } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../helpers/criticals.js";

type HostProps = Record<string, unknown> & { ref: (instance: GObject.Object | null) => void };

type Case = { prop: string; value: unknown; removed: unknown; host: (props: HostProps) => ReactNode };

const adjustment = new Gtk.Adjustment({ lower: 0, upper: 10, value: 4 });
const buffer = new Gtk.TextBuffer({ text: "Draft" });

const tabPage = ({ ref, ...props }: HostProps): ReactNode => (
    <AdwTabView>
        <AdwTabPage ref={ref} title="Inbox" {...props}>
            <GtkLabel label="Inbox" />
        </AdwTabPage>
    </AdwTabView>
);

const removeProp = async ({ prop, value, host }: Case): Promise<GObject.Object | null> => {
    const held: { current: GObject.Object | null } = { current: null };
    const ref = (instance: GObject.Object | null): void => {
        held.current = instance;
    };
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

    it("logs no critical when a combo box's child is removed", async () => {
        const { rerender } = await render(<GtkComboBox child={new Gtk.Label({ label: "Pick" })} />);

        const criticals = await collectCriticals(async () => {
            await rerender(<GtkComboBox />);
        });

        expect(criticals).toEqual([]);
    });
});
