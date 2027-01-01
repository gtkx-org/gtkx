import type * as GObject from "@gtkx/gi/gobject";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwShortcutsDialog,
    AdwShortcutsItem,
    AdwShortcutsSection,
    AdwSplitButton,
    AdwTabButton,
    AdwTabOverview,
    AdwTabPage,
    AdwTabView,
    AdwWindow,
} from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkCustomSorter,
    GtkEditableLabel,
    GtkEmojiChooser,
    GtkEntry,
    GtkExpander,
    GtkFrame,
    GtkLabel,
    GtkListView,
    GtkMenuButton,
    GtkScrolledWindow,
    GtkSignalListItemFactory,
    GtkToggleButton,
    GtkTreeExpander,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { act, render, screen } from "@gtkx/testing";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { beforeAll, describe, expect, it } from "vitest";
import { findAccessiblePath, openAccessibilityBus, readAccessibles } from "../helpers/accessibility-bus.js";
import { frames } from "../helpers/frames.js";

const ATSPI_COLUMN_HEADER = 10;

const LabelledButton = () => {
    const [entry, setEntry] = useState<Gtk.Entry | null>(null);

    return (
        <GtkBox>
            <GtkEntry ref={setEntry} text="text" visibility={false} invisibleChar={"*".charCodeAt(0)} />
            <GtkButton iconName="edit-copy-symbolic" accessibleLabelledBy={entry ? [entry] : undefined} />
        </GtkBox>
    );
};

process.env.GTK_A11Y = "atspi";
process.env.AT_SPI_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;

describe.runIf(future.v3UseGlitter)("what a screen reader says", () => {
    let application: Awaited<ReturnType<typeof openAccessibilityBus>>["application"];

    const readNames = async (role: string): Promise<(string | null)[]> => {
        const names: (string | null)[] = [];

        for await (const { name } of readAccessibles(await application, role)) {
            names.push(name);
        }

        return names;
    };

    const readFirst = async (role: string): Promise<unknown> => {
        for await (const accessible of readAccessibles(await application, role)) {
            return accessible;
        }

        return null;
    };

    beforeAll(async () => {
        ({ application } = await openAccessibilityBus());
    });

    it("is the text that an entry displays when the entry labels a button", async () => {
        await render(<LabelledButton />);
        await expect(readNames("button")).resolves.toEqual(["****"]);
    });

    it.each<[string, string, ReactNode]>([
        ["a button", "button", <GtkButton key="button" label="3" accessibleLabel="Reply, 3 replies" />],
        [
            "a tree expander",
            "button",
            <GtkTreeExpander key="expander" accessibleLabel="Reply, 3 replies">
                <GtkLabel label="3" />
            </GtkTreeExpander>,
        ],
        [
            "the entry in a frame",
            "text box",
            <GtkFrame key="frame" label="Post">
                <GtkEntry accessibleLabel="Reply, 3 replies" />
            </GtkFrame>,
        ],
        [
            "an editable label",
            "text box",
            <GtkEditableLabel key="editable" text="3" accessibleLabel="Reply, 3 replies" />,
        ],
    ])("is the label that the app gives %s", async (_widget, role, content) => {
        await render(content);
        await expect(readNames(role)).resolves.toContain("Reply, 3 replies");
    });

    it("is the label of an expander without what it shows", async () => {
        await render(
            <GtkExpander label="Details" expanded>
                <GtkLabel label="Inside" />
            </GtkExpander>,
        );

        await expect(readNames("button")).resolves.toEqual(["Details"]);
    });

    it("is the text of a toggle button in a frame without a label", async () => {
        await render(
            <GtkFrame>
                <GtkToggleButton label="Bold" />
            </GtkFrame>,
        );

        await expect(readNames("toggle button")).resolves.toEqual(["Bold"]);
    });

    it("is a name for the search field of an emoji chooser", async () => {
        const button = createRef<Gtk.MenuButton>();
        await render(<GtkMenuButton ref={button} popover={<GtkEmojiChooser />} />);
        await act(() => button.current?.popup());
        await expect(readFirst("search box")).resolves.toMatchObject({ name: "Search" });
    });

    it("tells that the title of a column is a header and how the column is sorted", async () => {
        const view = createRef<Gtk.ColumnView>();

        await render(
            <GtkColumnView ref={view}>
                <GtkColumnViewColumn title="Name" sorter={<GtkCustomSorter sortFunc={() => 0} />} />
            </GtkColumnView>,
        );

        const column = view.current?.getColumns().getItem(0);

        await act(() => {
            view.current?.sortByColumn(column instanceof Gtk.ColumnViewColumn ? column : null, Gtk.SortType.DESCENDING);
        });

        await expect(readFirst("column header")).resolves.toMatchObject({
            name: "Name",
            role: ATSPI_COLUMN_HEADER,
            attributes: { sort: "descending" },
        });
    });

    it("is the title of each tab in a tab overview", async () => {
        const Overview = () => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <AdwTabOverview view={view} open>
                    <AdwTabView ref={setView}>
                        {["One", "Two"].map((title) => (
                            <AdwTabPage key={title} title={title}>
                                <GtkLabel label={title} />
                            </AdwTabPage>
                        ))}
                    </AdwTabView>
                </AdwTabOverview>
            );
        };

        await render(<Overview />);
        const names = await readNames("tab");
        expect(names.toSorted()).toEqual(["One", "Two"]);
    });

    it("is the label of a tab button, also for the button inside it", async () => {
        await render(<AdwTabButton accessibleLabel="Open documents" />);
        await expect(readNames("button")).resolves.toEqual(["Open documents", "Open documents"]);
    });

    it("tells the two buttons of a split button apart", async () => {
        await render(<AdwSplitButton iconName="tab-new-symbolic" tooltipText="New Tab" dropdownTooltip="More Tabs" />);
        await expect(readNames("button")).resolves.toContain("New Tab");
    });

    it("includes the keys of a shortcut", async () => {
        await render(
            <AdwWindow defaultWidth={800} defaultHeight={600}>
                <AdwShortcutsDialog>
                    <AdwShortcutsSection title="General">
                        <AdwShortcutsItem title="Next Page" accelerator="&lt;Alt&gt;Right" />
                    </AdwShortcutsSection>
                </AdwShortcutsDialog>
            </AdwWindow>,
            { container: rootElement },
        );

        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM)).toHaveAccessibleDescription("Alt+Right");
    });

    it("is the label of the focused row of a list, also when the row is scrolled out of view", async () => {
        const names = Gtk.StringList.new(Array.from({ length: 600 }, (_, index) => `Row ${String(index)}`));

        const nameRow = (row: GObject.Object): void => {
            if (row instanceof Gtk.ListItem) {
                row.setAccessibleLabel(`Row ${String(row.getPosition())}`);
                row.setChild(new Gtk.Label({ label: "text" }));
            }
        };

        await render(
            <GtkScrolledWindow name="scrolled" heightRequest={300}>
                <GtkListView
                    name="log"
                    model={Gtk.NoSelection.new(names)}
                    factory={<GtkSignalListItemFactory onBind={nameRow} />}
                />
            </GtkScrolledWindow>,
        );

        await act(() => screen.getByName("log").grabFocus());
        await act(() => screen.getByName("scrolled", { as: Gtk.ScrolledWindow }).getVadjustment().setValue(5000));
        await frames(screen.getByName("log"), 3);
        await expect(readNames("list item")).resolves.toContain("Row 0");
    });

    it("comes from another object for a tab that moved to another window", async () => {
        const first = createRef<Adw.TabView>();
        const second = createRef<Adw.TabView>();

        await render(
            <>
                <AdwWindow>
                    <AdwTabView ref={first} />
                </AdwWindow>
                <AdwWindow>
                    <AdwTabView ref={second} />
                </AdwWindow>
            </>,
            { container: rootElement },
        );

        const page = first.current?.append(new Gtk.Label({ label: "Notes" }));
        const readPath = async () => findAccessiblePath(await application, "tab panel");
        const before = await readPath();

        if (page && second.current) {
            first.current?.transferPage(page, second.current, 0);
        }

        expect(before).not.toBeNull();
        await expect(readPath()).resolves.not.toBe(before);
    });
});
