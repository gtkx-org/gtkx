import type { GMenuProps } from "@gtkx/jsx/gio";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu, GMenuItem, GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkBox, GtkButton, GtkEntry, GtkLabel, GtkMenuButton, GtkPopoverMenu, GtkPopoverMenuBar } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { type ReactElement, type ReactNode, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type Items = NonNullable<GMenuProps["items"]>;
type HeldSection = { section: Gtk.Widget; menuBox: WeakRef<Gtk.Widget> };

const ARCHIVE: Items[number] = { label: "Archive", action: "card.archive" };
const RESTORE: Items[number] = { label: "Restore", action: "card.restore" };
const MOVE_TO: Items[number] = { label: "Move To", submenu: [{ label: "Backlog", action: "card.move" }] };
const DUE_DATE: Items[number] = { custom: "due-date" };

const hosts: { host: string; Host: (props: { menu: Gio.MenuModel | null }) => ReactNode }[] = [
    {
        host: "a popover menu that is mounted again",
        Host: ({ menu }) => (
            <GtkButton label="Card">{menu !== null && <GtkPopoverMenu visible menuModel={menu} />}</GtkButton>
        ),
    },
    {
        host: "a popover menu that shows it again",
        Host: ({ menu }) => (
            <GtkButton label="Card">
                <GtkPopoverMenu visible menuModel={menu} />
            </GtkButton>
        ),
    },
];

const PLAN: Items[number] = { label: "Plan" };
const DONE: Items[number] = { label: "Done" };
const COLUMNS: Items[number] = { label: "Columns", submenu: [{ label: "Backlog" }] };
const TODAY: Items[number] = { label: "Today", section: [PLAN, COLUMNS] };
const LATER: Items[number] = { label: "Later", section: [DONE] };
const MORE: Items[number] = { label: "More", submenu: [PLAN, COLUMNS] };

const CardMenu = ({ items }: { items: Items }) => (
    <GtkButton label="Card">
        <GtkPopoverMenu
            visible
            menuModel={
                <GMenu>
                    <GMenuItem section={<GMenu items={items} />} />
                </GMenu>
            }
            customChildren={{ "due-date": <GtkLabel label="Due Date" /> }}
        />
    </GtkButton>
);

const entryText = (entry: Gtk.Widget): string | null => {
    const text = new GObject.Value();
    text.init(GObject.TYPE_STRING);
    entry.getProperty("text", text);

    return text.getString();
};

const shownEntries = async (): Promise<(string | null)[]> => {
    const entries = await screen.findAllByRole(Gtk.AccessibleRole.MENU_ITEM);

    return entries.filter((entry) => entry.getCssName() === "modelbutton").map(entryText);
};

const requireParent = (widget: Gtk.Widget): Gtk.Widget => {
    const parent = widget.getParent();

    if (parent === null) {
        throw new Error("Expected the widget to have a parent");
    }

    return parent;
};

const holdSection = async (label: string): Promise<HeldSection> => {
    const entry = await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: label });
    const section = requireParent(requireParent(entry));

    return { section, menuBox: new WeakRef(requireParent(requireParent(section))) };
};

const collectMenuBox = async ({ menuBox }: HeldSection): Promise<void> => {
    await gcUntil(() => menuBox.deref() === undefined);
    expect(menuBox.deref()).toBeUndefined();
};

const cardMenu = (): { menu: Gio.Menu; section: Gio.Menu } => {
    const menu = new Gio.Menu();
    const section = new Gio.Menu();
    section.append("Archive", "card.archive");
    menu.appendSection(null, section);

    return { menu, section };
};

const columnMenu = (): Gio.Menu => {
    const menu = new Gio.Menu();
    menu.append("Backlog", "card.move");

    return menu;
};

const requireEntry = (name: string): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name });

const openEntries = async (names: string[]): Promise<void> => {
    for (const name of names) {
        await userEvent.click(requireEntry(name));
    }
};

const changeMenu = async (find: () => Gtk.Widget, change: () => Promise<void>): Promise<void> => {
    const witness = finalizationWitness(find());
    await change();
    await gcUntil(() => !isNativeHandleAlive(witness));
    expect(isNativeHandleAlive(witness)).toBe(false);
};

const requireColumns = (): Gtk.Widget => requireEntry("Columns");

const requireColumnsMenu = (): Gtk.Widget => {
    const menu = requireEntry("Backlog").getAncestor(Gtk.PopoverMenu);

    if (menu === null) {
        throw new Error("Expected the entry to be in a menu");
    }

    return menu;
};

const moveToDone = async (): Promise<void> => {
    await userEvent.hover(requireEntry("Plan"));

    await waitFor(() => {
        expect(requireEntry("Plan")).toHaveFocus();
    });

    await userEvent.keyboard("{ArrowDown}");
    expect(requireEntry("Done")).toHaveFocus();
};

const SlidingMenu = ({ items, isOpen = true }: { items: Items; isOpen?: boolean }) => (
    <GtkButton label="Card">
        <GtkPopoverMenu visible={isOpen} menuModel={<GMenu items={items} />} />
    </GtkButton>
);

const NestedMenu = ({ menuModel }: { menuModel: ReactElement }) => (
    <GtkBox>
        <GtkEntry />
        <GtkButton label="Card">
            <GtkPopoverMenu visible flags={Gtk.PopoverMenuFlags.NESTED} menuModel={menuModel} />
        </GtkButton>
    </GtkBox>
);

const MenuBar = ({ menuModel }: { menuModel: ReactElement }) => (
    <GtkPopoverMenuBar
        menuModel={
            <GMenu>
                <GMenuItem label="File" submenu={menuModel} />
            </GMenu>
        }
    />
);

describe("a menu with custom children whose entries change after a query", () => {
    it("shows a submenu added after a custom child", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<CardMenu items={[ARCHIVE]} />);
            expect(await shownEntries()).toEqual(["Archive"]);
            await rerender(<CardMenu items={[DUE_DATE, MOVE_TO, ARCHIVE]} />);
            expect(await shownEntries()).toEqual(["Move To", "Archive"]);
            expect(screen.getByText("Due Date")).toBeVisible();
        });

        expect(criticals).toEqual([]);
    });

    it("shows a custom child whose entry is removed and added again", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<CardMenu items={[DUE_DATE, ARCHIVE]} />);
            expect(await shownEntries()).toEqual(["Archive"]);
            await rerender(<CardMenu items={[ARCHIVE]} />);
            expect(screen.queryByText("Due Date")).toBeNull();
            await rerender(<CardMenu items={[DUE_DATE, ARCHIVE]} />);
            expect(await shownEntries()).toEqual(["Archive"]);
            expect(screen.getByText("Due Date")).toBeVisible();
        });

        expect(criticals).toEqual([]);
    });

    it.each([
        { kind: "an entry", added: RESTORE },
        { kind: "a submenu", added: MOVE_TO },
    ])("adds $kind only to the section it shows", async ({ added }) => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<CardMenu items={[ARCHIVE]} />);
            const held = await holdSection("Archive");
            await rerender(<CardMenu items={[DUE_DATE, ARCHIVE]} />);
            await collectMenuBox(held);
            await rerender(<CardMenu items={[DUE_DATE, ARCHIVE, added]} />);
            expect(await shownEntries()).toEqual(["Archive", added.label]);
            expect(held.section.getFirstChild()).toBeNull();
        });

        expect(criticals).toEqual([]);
    });
});

describe("an application's menu that changes while it is not shown", () => {
    it.each(hosts)("shows the added submenu in $host", async ({ Host }) => {
        const { menu, section } = cardMenu();

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<Host menu={menu} />);
            const held = await holdSection("Archive");
            await rerender(<Host menu={null} />);
            await collectMenuBox(held);
            section.appendSubmenu("Move To", columnMenu());
            await rerender(<Host menu={menu} />);
            expect(await shownEntries()).toEqual(["Archive", "Move To"]);
        });

        expect(criticals).toEqual([]);
    });

    it("shows the added submenu in the popover a menu button builds for it", async () => {
        const { menu, section } = cardMenu();

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<GtkMenuButton label="Card" menuModel={menu} />);
            await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Card" }));
            const held = await holdSection("Archive");
            await userEvent.keyboard("{Escape}");
            await rerender(<GtkMenuButton label="Card" menuModel={null} />);
            await collectMenuBox(held);
            section.appendSubmenu("Move To", columnMenu());
            await rerender(<GtkMenuButton label="Card" menuModel={menu} />);
            await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Card" }));
            expect(await shownEntries()).toEqual(["Archive", "Move To"]);
        });

        expect(criticals).toEqual([]);
    });
});

const nestedHosts = [
    { host: "a nested menu", Host: NestedMenu, open: ["Columns"] },
    { host: "a menu bar", Host: MenuBar, open: ["File", "Columns"] },
];

describe("an open menu whose entries change", () => {
    it.each([
        {
            change: "its section moves",
            open: ["Columns"],
            from: [TODAY, LATER],
            to: [LATER, TODAY],
            outer: ["Done", "Plan", "Columns"],
        },
        {
            change: "the entry around it moves",
            open: ["More", "Columns"],
            from: [MORE, DONE],
            to: [DONE, MORE],
            outer: ["More", "Plan", "Columns"],
        },
    ])("keeps the shown submenu and its back button when $change", async ({ open, from, to, outer }) => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<SlidingMenu items={from} />);
            await openEntries(open);
            await changeMenu(requireColumns, () => rerender(<SlidingMenu items={to} />));
            expect(await shownEntries()).toEqual(["Columns", "Backlog"]);
            await userEvent.click(requireEntry("Columns"));
            expect(await shownEntries()).toEqual(outer);
        });

        expect(criticals).toEqual([]);
    });

    it("shows its first page when the shown submenu leaves with a section of an application's menu", async () => {
        const section = new Gio.Menu();
        section.appendSubmenu("Columns", columnMenu());

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<SlidingMenu items={[{ section }, DONE]} />);
            await openEntries(["Columns"]);
            await changeMenu(requireColumns, () => rerender(<SlidingMenu items={[DONE]} />));
            expect(await shownEntries()).toEqual(["Done"]);
        });

        expect(criticals).toEqual([]);
    });

    it("goes back from a submenu whose section moved before the menu opened", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<SlidingMenu isOpen={false} items={[TODAY, LATER]} />);
            await rerender(<SlidingMenu isOpen={false} items={[LATER, TODAY]} />);
            await gcUntil(() => false, 10);
            await rerender(<SlidingMenu items={[LATER, TODAY]} />);
            await openEntries(["Columns"]);
            expect(await shownEntries()).toEqual(["Columns", "Backlog"]);
            await userEvent.click(requireEntry("Columns"));
            expect(await shownEntries()).toEqual(["Done", "Plan", "Columns"]);
        });

        expect(criticals).toEqual([]);
    });

    describe.each(nestedHosts)("in $host", ({ Host, open }) => {
        it.each([
            {
                change: "gets another label",
                to: [PLAN, DONE, { ...COLUMNS, label: "Lists" }],
                shown: ["Plan", "Done", "Lists"],
            },
            { change: "is removed", to: [PLAN, DONE], shown: ["Plan", "Done"] },
        ])("goes on to the other entries after the entry of the open submenu $change", async ({ to, shown }) => {
            const criticals = await collectCriticals(async () => {
                const { rerender } = await render(<Host menuModel={<GMenu items={[PLAN, DONE, COLUMNS]} />} />);
                await openEntries(open);
                expect(await shownEntries()).toEqual(["Plan", "Done", "Columns", "Backlog"]);
                await changeMenu(requireColumnsMenu, () => rerender(<Host menuModel={<GMenu items={to} />} />));
                await moveToDone();
                expect(await shownEntries()).toEqual(shown);
            });

            expect(criticals).toEqual([]);
        });
    });

    it("goes on to the other entries after the open submenu is removed while the focus is outside the menu", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<NestedMenu menuModel={<GMenu items={[PLAN, DONE, COLUMNS]} />} />);
            await openEntries(["Columns"]);
            await act(() => void screen.getByRole(Gtk.AccessibleRole.TEXT_BOX).grabFocus());

            await changeMenu(requireColumnsMenu, () =>
                rerender(<NestedMenu menuModel={<GMenu items={[PLAN, DONE]} />} />),
            );

            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveFocus();
            await moveToDone();
            expect(await shownEntries()).toEqual(["Plan", "Done"]);
        });

        expect(criticals).toEqual([]);
    });

    it("goes on to the entries of the menu that replaces its own while a submenu is open", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(
                <NestedMenu menuModel={<GMenu key="card" items={[PLAN, DONE, COLUMNS]} />} />,
            );

            await openEntries(["Columns"]);

            await changeMenu(requireColumnsMenu, () =>
                rerender(<NestedMenu menuModel={<GMenu key="list" items={[PLAN, DONE, RESTORE]} />} />),
            );

            await moveToDone();
            expect(await shownEntries()).toEqual(["Plan", "Done", "Restore"]);
        });

        expect(criticals).toEqual([]);
    });
});

describe("a menu with an entry that hides while its action is disabled", () => {
    const RENAME: Items[number] = { label: "Rename", action: "card.rename", hiddenWhen: "action-disabled" };
    const EDIT: Items[number] = { label: "Edit", submenu: [RENAME] };
    const actionGroups = <GSimpleActionGroup prefix="card" actions={<GSimpleAction name="rename" />} />;

    const popover = (items: Items, flags?: Gtk.PopoverMenuFlags): ReactElement => (
        <GtkButton label="Card">
            <GtkPopoverMenu
                visible
                flags={flags}
                actionGroups={actionGroups}
                menuModel={<GMenu items={items} />}
                customChildren={{ "due-date": <GtkLabel label="Due Date" /> }}
            />
        </GtkButton>
    );

    const menuBar = (items: Items): ReactElement => (
        <GtkPopoverMenuBar actionGroups={actionGroups} menuModel={<GMenu items={items} />} />
    );

    it("unmounts with its custom child", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(popover([RENAME, DUE_DATE]));
            expect(await shownEntries()).toEqual(["Rename"]);
            await rerender(<GtkButton label="Card" />);
            expect(screen.queryByText("Rename")).toBeNull();
        });

        expect(criticals).toEqual([]);
    });

    it.each([
        {
            change: "a custom child is added",
            from: popover([RENAME]),
            to: popover([RENAME, DUE_DATE]),
            shown: ["Rename"],
        },
        {
            change: "a custom child is removed",
            from: popover([RENAME, DUE_DATE]),
            to: popover([RENAME]),
            shown: ["Rename"],
        },
        {
            change: "its nested submenu moves",
            from: popover([EDIT, DONE], Gtk.PopoverMenuFlags.NESTED),
            to: popover([DONE, EDIT], Gtk.PopoverMenuFlags.NESTED),
            shown: ["Done", "Edit"],
        },
        {
            change: "its menu in a menu bar moves",
            from: menuBar([EDIT, MORE]),
            to: menuBar([MORE, EDIT]),
            shown: [],
        },
    ])("stays usable when $change", async ({ from, to, shown }) => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(from);
            await rerender(to);
            expect(await shownEntries()).toEqual(shown);
        });

        expect(criticals).toEqual([]);
    });
});

describe("a menu whose submenus share a label", () => {
    const LISTS: Items[number] = { label: "More", submenu: [PLAN, { label: "More", submenu: [{ label: "Backlog" }] }] };
    const MAIN: Items[number] = { label: "main", submenu: [{ label: "Backlog" }] };
    const HOME: Items[number] = { label: "Home", section: [{ label: "Columns", submenu: [{ label: "Kitchen" }] }] };

    const collectOtherCriticals = async (run: () => Promise<void>): Promise<string[]> => {
        const criticals = await collectCriticals(run);

        return criticals.filter((critical) => !/duplicate child name in GtkStack/iu.test(critical));
    };

    const NestedItems = ({ items }: { items: Items }) => <NestedMenu menuModel={<GMenu items={items} />} />;

    const openEntry = async (name: string, position = 0): Promise<void> => {
        const entry = screen.getAllByRole(Gtk.AccessibleRole.MENU_ITEM, { name }).at(position);

        if (entry === undefined) {
            throw new Error(`Expected an entry named ${name}`);
        }

        await userEvent.click(entry);
    };

    it.each([
        { change: "the inner one leaves", to: [{ ...MORE, submenu: [PLAN] }, DONE], outer: ["More", "Done"] },
        {
            change: "the inner one gets another label",
            to: [{ ...MORE, submenu: [PLAN, COLUMNS] }, DONE],
            outer: ["More", "Done"],
        },
        { change: "both move", to: [DONE, LISTS], outer: ["Done", "More"] },
    ])("keeps the shown submenu and its back button when $change", async ({ to, outer }) => {
        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<SlidingMenu items={[LISTS, DONE]} />);
            await openEntry("More");
            await rerender(<SlidingMenu items={to} />);
            const [title, first] = await shownEntries();
            expect([title, first]).toEqual(["More", "Plan"]);
            await openEntry("More");
            expect(await shownEntries()).toEqual(outer);
        });

        expect(criticals).toEqual([]);
    });

    it("opens the submenu that is left when the other one leaves", async () => {
        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<SlidingMenu items={[TODAY, HOME]} />);
            await rerender(<SlidingMenu items={[HOME]} />);
            await openEntries(["Columns"]);
            expect(await shownEntries()).toEqual(["Columns", "Kitchen"]);
            await openEntries(["Columns"]);
            expect(await shownEntries()).toEqual(["Columns"]);
        });

        expect(criticals).toEqual([]);
    });

    it.each([
        { host: "a sliding menu", Host: SlidingMenu },
        { host: "a nested menu", Host: NestedItems },
    ])("shows the other entries of $host when a submenu named like its first page leaves", async ({ Host }) => {
        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<Host items={[PLAN, MAIN, DONE]} />);
            await rerender(<Host items={[PLAN, DONE]} />);
            expect(await shownEntries()).toEqual(["Plan", "Done"]);
        });

        expect(criticals).toEqual([]);
    });

    it("shows the entries of a nested menu when a submenu named like its first page moves with the ones around it", async () => {
        const around: Items[number] = { label: "More", submenu: [{ label: "Lists", submenu: [MAIN] }] };

        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<NestedItems items={[around, DONE]} />);
            await rerender(<NestedItems items={[DONE, around]} />);
            await openEntries(["More", "Lists", "main"]);
            expect(await shownEntries()).toEqual(["Done", "More", "Lists", "main", "Backlog"]);
        });

        expect(criticals).toEqual([]);
    });

    it.each([
        { host: "a sliding menu", Host: SlidingMenu },
        { host: "a nested menu", Host: NestedItems },
    ])("keeps the shown submenu of $host when it moves and another one has the same entries", async ({ Host }) => {
        const onMoveFirst = vi.fn();
        const onMoveSecond = vi.fn();

        const card = (name: string): Items[number] => ({
            label: `The ${name} card`,
            section: [{ label: "Move", submenu: [{ label: "Backlog", action: `card.move-${name}` }] }],
        });

        const Cards = ({ items }: { items: Items }) => (
            <GtkBox
                actionGroups={
                    <GSimpleActionGroup
                        prefix="card"
                        actions={
                            <>
                                <GSimpleAction name="move-first" onActivate={onMoveFirst} />
                                <GSimpleAction name="move-second" onActivate={onMoveSecond} />
                            </>
                        }
                    />
                }
            >
                <Host items={items} />
            </GtkBox>
        );

        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<Cards items={[card("first"), card("second"), LATER]} />);
            await openEntry("Move", -1);
            await rerender(<Cards items={[card("first"), LATER, card("second")]} />);
            await openEntries(["Backlog"]);
        });

        expect(onMoveFirst).not.toHaveBeenCalled();
        expect(onMoveSecond).toHaveBeenCalledOnce();
        expect(criticals).toEqual([]);
    });

    it("leaves the other submenu closed when the open one leaves", async () => {
        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<NestedItems items={[TODAY, HOME, LATER]} />);
            await openEntry("Columns");
            expect(await shownEntries()).toEqual(["Plan", "Columns", "Backlog", "Columns", "Done"]);
            await rerender(<NestedItems items={[HOME, LATER]} />);
            expect(await shownEntries()).toEqual(["Columns", "Done"]);
        });

        expect(criticals).toEqual([]);
    });

    it("keeps its custom child when one of them leaves", async () => {
        const LabeledMenu = ({ items }: { items: Items }) => (
            <GtkButton label="Card">
                <GtkPopoverMenu
                    visible
                    menuModel={<GMenu items={[...items, DUE_DATE]} />}
                    customChildren={{ "due-date": <GtkLabel label="Due Date" /> }}
                />
            </GtkButton>
        );

        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<LabeledMenu items={[LISTS]} />);
            await rerender(<LabeledMenu items={[{ ...MORE, submenu: [PLAN] }]} />);
            expect(screen.getByText("Due Date")).toBeVisible();
        });

        expect(criticals).toEqual([]);
    });

    it("shows the other entries after one of them leaves a menu rendered apart from its popover", async () => {
        const SharedMenu = ({ items }: { items: Items }) => {
            const [menu, setMenu] = useState<Gio.Menu | null>(null);

            return (
                <GtkButton label="Card">
                    {createPortal(<GMenu ref={setMenu} items={items} />, rootElement)}
                    <GtkPopoverMenu visible menuModel={menu} />
                </GtkButton>
            );
        };

        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<SharedMenu items={[PLAN, MAIN, DONE]} />);
            await rerender(<SharedMenu items={[PLAN, DONE]} />);
            expect(await shownEntries()).toEqual(["Plan", "Done"]);
        });

        expect(criticals).toEqual([]);
    });

    it.each([
        {
            change: "its button had no menu",
            renderButton: (menu: Gio.Menu | null) => <GtkMenuButton label="Card" menuModel={menu} />,
        },
        {
            change: "its popover was unmounted",
            renderButton: (menu: Gio.Menu | null) => (
                <GtkMenuButton label="Card" popover={menu && <GtkPopoverMenu menuModel={menu} />} />
            ),
        },
    ])("shows the entries that are left in a menu that changed while $change", async ({ renderButton }) => {
        const SharedMenu = ({ items, isShown }: { items: Items; isShown: boolean }) => {
            const [menu, setMenu] = useState<Gio.Menu | null>(null);

            return (
                <>
                    {createPortal(<GMenu ref={setMenu} items={items} />, rootElement)}
                    {renderButton(isShown ? menu : null)}
                </>
            );
        };

        const openCard = () => userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Card" }));

        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<SharedMenu isShown items={[LISTS, DONE]} />);
            await openCard();
            await openEntry("More");
            await rerender(<SharedMenu isShown={false} items={[LISTS, DONE]} />);
            await rerender(<SharedMenu isShown={false} items={[{ ...MORE, submenu: [PLAN] }, DONE]} />);
            await rerender(<SharedMenu isShown={false} items={[DONE]} />);
            await rerender(<SharedMenu isShown items={[DONE]} />);
            await openCard();
            expect(await shownEntries()).toEqual(["Done"]);
        });

        expect(criticals).toEqual([]);
    });

    it("keeps the entries of another menu that shows the same submenu of the application", async () => {
        const model = new Gio.Menu();
        const backlog = new Gio.Menu();
        backlog.append("Backlog", null);
        model.appendSubmenu("More", backlog);

        const Menus = ({ items }: { items: Items }) => (
            <GtkBox>
                <GtkMenuButton label="Card" menuModel={<GMenu items={items} />} />
                <SlidingMenu items={[{ label: "More", submenu: model }, DONE]} />
            </GtkBox>
        );

        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<Menus items={[{ label: "Move", submenu: model }, DONE]} />);
            await rerender(<Menus items={[DONE]} />);
            expect(await shownEntries()).toEqual(["More", "Done"]);
            await openEntry("More");
            expect(await shownEntries()).toEqual(["More", "More"]);
        });

        expect(criticals).toEqual([]);
    });

    it("shows the entries of a menu bar with a custom child after the submenu around one of them leaves", async () => {
        const around: Items[number] = { label: "More", submenu: [{ label: "Lists", submenu: [MAIN, PLAN] }] };

        const LabeledBar = ({ items }: { items: Items }) => (
            <GtkPopoverMenuBar
                menuModel={<GMenu items={[{ label: "File", submenu: [...items, DUE_DATE] }]} />}
                customChildren={{ "due-date": <GtkLabel label="Due Date" /> }}
            />
        );

        const criticals = await collectOtherCriticals(async () => {
            const { rerender } = await render(<LabeledBar items={[around, DONE]} />);
            await openEntries(["File", "More"]);
            await rerender(<LabeledBar items={[DONE, around]} />);
            await rerender(<LabeledBar items={[DONE]} />);
            expect(await shownEntries()).toEqual(["Done"]);
            expect(screen.getByText("Due Date")).toBeVisible();
        });

        expect(criticals).toEqual([]);
    });

    it.each([true, false])("unmounts with its entries while its visibility is %s", async (isOpen) => {
        const criticals = await collectOtherCriticals(async () => {
            const { unmount } = await render(<SlidingMenu isOpen={isOpen} items={[LISTS, MAIN, DONE]} />);
            await unmount();
            await gcUntil(() => false, 10);
            expect(screen.queryByText("Card")).toBeNull();
        });

        expect(criticals).toEqual([]);
    });
});

describe("a menu whose only custom child leaves with its entry", () => {
    const DueDateMenu = ({ hasDueDate }: { hasDueDate: boolean }) => (
        <GtkButton label="Card">
            <GtkPopoverMenu
                visible
                menuModel={<GMenu items={hasDueDate ? [DUE_DATE, PLAN] : [PLAN]} />}
                customChildren={hasDueDate ? { "due-date": <GtkLabel label="Due Date" /> } : {}}
            />
        </GtkButton>
    );

    it("shows the child again when both come back", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<DueDateMenu hasDueDate />);
            await rerender(<DueDateMenu hasDueDate={false} />);
            expect(screen.queryByText("Due Date")).toBeNull();
            await gcUntil(() => false, 10);
            await rerender(<DueDateMenu hasDueDate />);
            expect(screen.getByText("Due Date")).toBeVisible();
        });

        expect(criticals).toEqual([]);
    });
});
