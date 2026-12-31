import type { DropTargetSetup } from "@gtkx/react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwSidebar, AdwSidebarItem, AdwSidebarSection } from "@gtkx/jsx/adw";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type PlacesProps = { titles: string[]; menu: Gio.Menu | null; filter?: Gtk.Filter | null; hasCounts?: boolean };

const menuWith = (label: string): Gio.Menu => {
    const menu = new Gio.Menu();
    menu.append(label, "places.open");

    return menu;
};

const sidebarMenu = menuWith("Sort");

const showing = (...titles: string[]): Gtk.CustomFilter =>
    Gtk.CustomFilter.new((item) => item instanceof Adw.SidebarItem && titles.includes(item.getTitle() ?? ""));

const expectCount = (title: string): void => {
    const count = screen.getByText(`${title} count`);
    expect(count).toBeRooted();
    expect(count.getAncestor(Gtk.ListBoxRow)).toBe(screen.getByText(title).getAncestor(Gtk.ListBoxRow));
};

const countedItem = (title: string): Adw.SidebarItem =>
    new Adw.SidebarItem({ title, suffix: new Gtk.Label({ label: `${title} count` }) });

const findList = (widget: Gtk.Widget): Gtk.ListBox | null => {
    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const list = child instanceof Gtk.ListBox ? child : findList(child);

        if (list !== null) {
            return list;
        }
    }

    return null;
};

describe.each([
    ["sidebar", Adw.SidebarMode.SIDEBAR],
    ["page", Adw.SidebarMode.PAGE],
])("Sidebar rows in %s mode", (_name, mode) => {
    const sidebar = createRef<Adw.Sidebar>();
    const section = createRef<Adw.SidebarSection>();

    const Places = ({ titles, menu, filter = null, hasCounts = false }: PlacesProps) => (
        <AdwSidebar ref={sidebar} mode={mode} filter={filter} menuModel={sidebarMenu}>
            <AdwSidebarSection ref={section} title="Places" menuModel={menu}>
                {titles.map((title) => (
                    <AdwSidebarItem
                        key={title}
                        title={title}
                        suffix={hasCounts ? <GtkLabel label={`${title} count`} /> : null}
                    />
                ))}
            </AdwSidebarSection>
        </AdwSidebar>
    );

    const focusFirstRow = (): void => {
        expect(sidebar.current?.grabFocus()).toBe(true);
    };

    const expectMenu = async (index: number, label: string): Promise<void> => {
        await act(() => {
            sidebar.current?.setSelected(index);
            focusFirstRow();
            sidebar.current?.activateAction("menu.popup", null);
        });

        expect(await screen.findByText(label)).toBeVisible();
    };

    it.each([
        ["", {}],
        [" of a filtered sidebar", { filter: showing("alpha", "beta") }],
        [" with a suffix", { hasCounts: true }],
        [" with a suffix of a filtered sidebar", { filter: showing("alpha", "beta"), hasCounts: true }],
    ])("opens the section's new menu after the focused item%s is removed", async (_kind, props) => {
        const { rerender } = await render(<Places titles={["alpha", "beta"]} menu={menuWith("Open")} {...props} />);
        focusFirstRow();
        await rerender(<Places titles={["beta"]} menu={menuWith("Reveal")} {...props} />);
        await expectMenu(0, "Reveal");
    });

    it("shows an item again whose section lost its menu while a filter hid the focused row", async () => {
        const { rerender } = await render(<Places titles={["alpha", "beta"]} menu={menuWith("Open")} />);
        focusFirstRow();

        await act(() => {
            sidebar.current?.setFilter(showing("beta"));
            section.current?.setMenuModel(null);
        });

        await rerender(<Places titles={["alpha", "beta"]} menu={menuWith("Reveal")} />);

        await act(() => {
            sidebar.current?.setFilter(null);
        });

        expect(screen.getByText("alpha")).toBeVisible();
        await expectMenu(0, "Reveal");
    });

    it("keeps the suffix of an item that a filter hides and shows after its row had the focus", async () => {
        const { rerender } = await render(<Places titles={["alpha", "beta"]} menu={null} hasCounts />);
        focusFirstRow();
        await rerender(<Places titles={["alpha", "beta"]} menu={null} hasCounts filter={showing("beta")} />);
        await rerender(<Places titles={["alpha", "beta"]} menu={null} hasCounts />);
        expectCount("alpha");
        expectCount("beta");
    });

    it("keeps the suffix of an item that stays while a filter shows the items around it", async () => {
        const titles = ["alpha", "beta", "gamma"];
        const { rerender } = await render(<Places titles={titles} menu={null} hasCounts filter={showing("beta")} />);
        expectCount("beta");
        await rerender(<Places titles={titles} menu={null} hasCounts filter={showing(...titles)} />);

        for (const title of titles) {
            expectCount(title);
        }
    });

    it.each([
        ["section.removeAll()", () => section.current?.removeAll()],
        ["sidebar.removeAll()", () => sidebar.current?.removeAll()],
        [
            "sidebar.remove()",
            () => {
                if (section.current !== null) {
                    sidebar.current?.remove(section.current);
                }
            },
        ],
    ])("shows a suffix and a menu again after %s took the focused item away", async (_way, remove) => {
        await render(<AdwSidebar ref={sidebar} mode={mode} menuModel={sidebarMenu} />);
        section.current = new Adw.SidebarSection({ menuModel: menuWith("Open") });
        const items = [countedItem("alpha"), countedItem("beta")];

        const addItems = () => {
            for (const item of items) {
                if (item.getSection() === null) {
                    section.current?.append(item);
                }
            }
        };

        await act(() => {
            addItems();

            if (section.current !== null) {
                sidebar.current?.append(section.current);
            }
        });

        focusFirstRow();

        await act(() => {
            remove();
            section.current?.setMenuModel(null);
            section.current?.setMenuModel(menuWith("Reveal"));
            addItems();

            if (section.current?.getSidebar() === null) {
                sidebar.current?.append(section.current);
            }
        });

        expectCount("alpha");
        expectCount("beta");
        await expectMenu(0, "Reveal");
    });

    it("keeps the suffix and the menu of an item when the mode and the menu change in one notification", async () => {
        await render(<Places titles={["alpha", "beta"]} menu={menuWith("Open")} hasCounts />);
        focusFirstRow();

        await act(() => {
            sidebar.current?.freezeNotify();
            sidebar.current?.setMode(mode === Adw.SidebarMode.PAGE ? Adw.SidebarMode.SIDEBAR : Adw.SidebarMode.PAGE);
            section.current?.setMenuModel(null);
            section.current?.setMenuModel(menuWith("Reveal"));
            sidebar.current?.thawNotify();
        });

        expectCount("alpha");
        expectCount("beta");
        await expectMenu(0, "Reveal");
    });

    it("keeps the suffix of a moved item when the app took only the section from a builder", async () => {
        const builder = Gtk.Builder.newFromString(
            `<interface>
                <object class="GtkWindow" id="window">
                    <property name="child">
                        <object class="AdwSidebar">
                            <property name="mode">${mode === Adw.SidebarMode.PAGE ? "page" : "sidebar"}</property>
                            <child><object class="AdwSidebarSection" id="section" /></child>
                        </object>
                    </property>
                </object>
            </interface>`,
            -1,
        );

        const window = builder.getObject("window") as Gtk.Window;
        const placed = builder.getObject("section") as Adw.SidebarSection;
        const item = countedItem("alpha");
        placed.append(item);
        window.present();

        await waitFor(() => {
            expect(window.getFocus()).toBeInstanceOf(Gtk.ListBoxRow);
        });

        placed.remove(item);
        placed.append(item);
        expect(item.getSuffix()?.getAncestor(Adw.Sidebar)).toBeInstanceOf(Adw.Sidebar);
        window.destroy();
    });

    it("finalizes the row and the suffix of a removed item that had the focus", async () => {
        const { rerender } = await render(<Places titles={["alpha", "beta"]} menu={null} hasCounts />);
        focusFirstRow();

        const witnesses = (() => {
            const count = screen.getByText("alpha count");

            return [count.getAncestor(Gtk.ListBoxRow), count].map((widget) => {
                expect(widget).toBeInstanceOf(Gtk.Widget);

                return finalizationWitness(widget as Gtk.Widget);
            });
        })();

        await rerender(<Places titles={["beta"]} menu={null} hasCounts />);
        await gcUntil(() => !witnesses.some(isNativeHandleAlive));
        expect(witnesses.map(isNativeHandleAlive)).toEqual([false, false]);
        expectCount("beta");
    });

    it("finalizes a sidebar and the rows of a section that outlives it", async () => {
        const { section, witnesses } = (() => {
            const owner = new Adw.Sidebar({ mode });
            const section = new Adw.SidebarSection();
            section.append(countedItem("alpha"));
            owner.append(section);
            const row = section.getItem(0)?.getSuffix()?.getAncestor(Gtk.ListBoxRow);
            expect(row).toBeInstanceOf(Gtk.ListBoxRow);

            return { section, witnesses: [owner, row as Gtk.Widget].map(finalizationWitness) };
        })();

        await gcUntil(() => !witnesses.some(isNativeHandleAlive));
        expect(witnesses.map(isNativeHandleAlive)).toEqual([false, false]);
        const sidebar = new Adw.Sidebar({ mode });
        sidebar.append(section);
        expect(section.getItem(0)?.getSuffix()?.getAncestor(Adw.Sidebar)).toBe(sidebar);
    });

    it("leaves the list of a finalized sidebar empty when its section gets an item", async () => {
        const { section, list, witness } = (() => {
            const owner = new Adw.Sidebar({ mode });
            const section = new Adw.SidebarSection();
            section.append(new Adw.SidebarItem({ title: "alpha" }));
            owner.append(section);

            return { section, list: findList(owner), witness: finalizationWitness(owner) };
        })();

        await gcUntil(() => !isNativeHandleAlive(witness));
        expect(isNativeHandleAlive(witness)).toBe(false);
        section.append(new Adw.SidebarItem({ title: "beta" }));
        expect(list).toBeInstanceOf(Gtk.ListBox);
        expect(list?.getFirstChild()).toBeNull();
    });
});

describe("Drops on sidebar items", () => {
    const texts = { actions: Gdk.DragAction.COPY, types: [GObject.TYPE_STRING] };
    const numbers = { actions: Gdk.DragAction.MOVE, types: [GObject.TYPE_INT] };

    const setup = async (dropTarget?: DropTargetSetup | null) => {
        const drops: [number, string | null][] = [];

        const folders = (titles: string[], target?: DropTargetSetup | null) => (
            <AdwSidebar
                dropTarget={target}
                onDrop={(index, value) => {
                    drops.push([index, value.getString()]);

                    return true;
                }}
            >
                <AdwSidebarSection>
                    {titles.map((title) => (
                        <AdwSidebarItem key={title} title={title} />
                    ))}
                </AdwSidebarSection>
            </AdwSidebar>
        );

        const { rerender } = await render(folders(["Inbox", "Archive"], dropTarget));

        return {
            drops,
            rerender: (titles: string[], target?: DropTargetSetup | null) => rerender(folders(titles, target)),
        };
    };

    it("takes a drop on an item, also on one that is added later", async () => {
        const { drops, rerender } = await setup(texts);
        await userEvent.drop(screen.getByText("Archive"), "report");
        await rerender(["Inbox", "Archive", "Trash"], texts);
        await userEvent.drop(screen.getByText("Trash"), "draft");

        expect(drops).toEqual([
            [1, "report"],
            [2, "draft"],
        ]);
    });

    it("takes the content that a changed drop target accepts", async () => {
        const { drops, rerender } = await setup(numbers);
        await userEvent.drop(screen.getByText("Inbox"), "report");
        await rerender(["Inbox", "Archive"], texts);
        await userEvent.drop(screen.getByText("Inbox"), "draft");
        expect(drops).toEqual([[0, "draft"]]);
    });

    it.each([
        ["null", null],
        ["omission", undefined],
    ])("turns drops off with %s", async (_kind, target) => {
        const { drops, rerender } = await setup(texts);
        await rerender(["Inbox", "Archive"], target);
        await userEvent.drop(screen.getByText("Inbox"), "report");
        expect(drops).toEqual([]);
    });
});
