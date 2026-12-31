import type * as GObject from "@gtkx/gi/gobject";
import type { GMenuItemProps, GMenuProps } from "@gtkx/jsx/gio";
import type { ReactElement, ReactNode, RefObject } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu, GMenuItem, GSimpleAction, GSimpleActionGroup, GThemedIcon } from "@gtkx/jsx/gio";
import {
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkCalendar,
    GtkCallbackAction,
    GtkEntry,
    GtkEventControllerFocus,
    GtkLabel,
    GtkMenuButton,
    GtkPopoverMenu,
    GtkPopoverMenuBar,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
    GtkText,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createAppIdFactory } from "../helpers/unique-name.js";

declare module "@gtkx/jsx/gio" {
    interface GMenuItemProps {
        badge?: { text: string; format?: (text: string) => string };
        emblem?: ReactElement;
        children?: ReactNode;
    }
}

type MenuRef = RefObject<Gtk.PopoverMenu | null>;
type MenuItem = NonNullable<GMenuProps["items"]>[number];

const FILE_SUBMENU_ITEMS: MenuItem[] = [
    {
        label: "File",
        submenu: [
            { label: "New", action: "win.new" },
            { label: "Open", action: "win.open" },
        ],
    },
];

const NESTED_SUBMENU_ITEMS: MenuItem[] = [
    {
        label: "File",
        submenu: [
            {
                label: "Recent",
                submenu: [
                    { label: "File 1", action: "win.f1" },
                    { label: "File 2", action: "win.f2" },
                ],
            },
        ],
    },
];

const APP_FLAGS = Gio.ApplicationFlags.NON_UNIQUE;
const uniqueAppId = createAppIdFactory("org.gtkx.popovermenutest");

const itemLabel = (model: Gio.MenuModel, index: number): string | null => {
    const variant = model.getItemAttributeValue(index, Gio.MENU_ATTRIBUTE_LABEL, null);

    if (!variant) {
        return null;
    }

    const [text] = variant.dupString();

    return typeof text === "string" ? text : null;
};

const itemAction = (model: Gio.MenuModel, index: number): string | null => {
    const variant = model.getItemAttributeValue(index, Gio.MENU_ATTRIBUTE_ACTION, null);

    if (!variant) {
        return null;
    }

    const [text] = variant.dupString();

    return typeof text === "string" ? text : null;
};

const itemTarget = (model: Gio.MenuModel, index: number): string | null =>
    model.getItemAttributeValue(index, Gio.MENU_ATTRIBUTE_TARGET, null)?.print(true) ?? null;

const sectionAt = (model: Gio.MenuModel, index: number): Gio.MenuModel | null =>
    model.getItemLink(index, Gio.MENU_LINK_SECTION);

const submenuAt = (model: Gio.MenuModel, index: number): Gio.MenuModel | null =>
    model.getItemLink(index, Gio.MENU_LINK_SUBMENU);

const requireModel = (menu: Gtk.PopoverMenu | Gtk.PopoverMenuBar | null): Gio.MenuModel => {
    const model = menu?.getMenuModel();

    if (!model) {
        throw new Error("Expected menu model");
    }

    return model;
};

const requireLink = (model: Gio.MenuModel | null): Gio.MenuModel => {
    if (!model) {
        throw new Error("Expected linked menu model");
    }

    return model;
};

const renderPopoverMenu = async (items: MenuItem[]): Promise<Gio.MenuModel> => {
    const ref = createRef<Gtk.PopoverMenu>();
    await render(<GtkPopoverMenu ref={ref} menuModel={<GMenu items={items} />} />);

    return requireModel(ref.current);
};

const ItemListApp = ({ menuRef, items }: { menuRef: MenuRef; items: string[] }) => (
    <GtkPopoverMenu
        ref={menuRef}
        menuModel={<GMenu items={items.map((label) => ({ label, action: `win.${label.replaceAll(/\s+/g, "")}` }))} />}
    />
);

const renderItemListTransition = async (
    initialItems: string[],
    updatedItems: string[],
    betweenRenders?: (initial: Gio.MenuModel) => void,
): Promise<Gio.MenuModel> => {
    const ref = createRef<Gtk.PopoverMenu>();
    const { rerender } = await render(<ItemListApp menuRef={ref} items={initialItems} />);
    const menu = ref.current;
    const model = requireModel(menu);
    betweenRenders?.(model);
    await rerender(<ItemListApp menuRef={ref} items={updatedItems} />);
    expect(ref.current).toBe(menu);
    expect(requireModel(ref.current)).toBe(model);

    return model;
};

const SingleEntryApp = ({ menuRef, entry }: { menuRef: MenuRef; entry: MenuItem }) => (
    <GtkPopoverMenu ref={menuRef} menuModel={<GMenu items={[entry]} />} />
);

const LabeledItemApp = ({ menuRef, label }: { menuRef: MenuRef; label: string }) => (
    <SingleEntryApp menuRef={menuRef} entry={{ label, action: "win.item" }} />
);

const RemovableItemApp = ({ menuRef, shouldShowItem }: { menuRef: MenuRef; shouldShowItem: boolean }) => (
    <GtkPopoverMenu
        ref={menuRef}
        menuModel={<GMenu items={shouldShowItem ? [{ label: "Removable", action: "win.r" }] : []} />}
    />
);

const buildDeepItems = (quitLabel: string): MenuItem[] => [
    { label: "Open", action: "win.open" },
    { label: "Edit", submenu: [{ label: "Cut", action: "win.cut" }] },
    { label: "App", section: [{ label: quitLabel, action: "app.quit" }] },
];

const DeepMenuApp = ({ menuRef, quitLabel }: { menuRef: MenuRef; quitLabel: string }) => (
    <GtkPopoverMenu ref={menuRef} menuModel={<GMenu items={buildDeepItems(quitLabel)} />} />
);

const recordItemsChanged = (model: Gio.MenuModel): number[][] => {
    const changes: number[][] = [];

    model.connect("items-changed", (position, removed, added) => {
        changes.push([position, removed, added]);
    });

    return changes;
};

const observeItemsChanged = (model: Gio.MenuModel): { count: number } => {
    const observed = { count: 0 };

    model.connect("items-changed", () => {
        observed.count++;
    });

    return observed;
};

const setupDeepMenu = async () => {
    const ref = createRef<Gtk.PopoverMenu>();
    const { rerender } = await render(<DeepMenuApp menuRef={ref} quitLabel="Quit" />);

    return { ref, rerender };
};

const GrowingSubmenuApp = ({ menuRef, hasExtraItem }: { menuRef: MenuRef; hasExtraItem: boolean }) => {
    const submenu: MenuItem[] = [{ label: "Cut", action: "win.cut" }];

    if (hasExtraItem) {
        submenu.push({ label: "Copy", action: "win.copy" });
    }

    return <SingleEntryApp menuRef={menuRef} entry={{ label: "Edit", submenu }} />;
};

const fileMenuItems = (items: MenuItem[], recent: MenuItem[]): MenuItem[] => [
    { label: "File", submenu: [{ label: "Open" }, { section: recent }, ...items] },
];

const FileMenuBar = ({ items = [], recent = [] }: { items?: MenuItem[]; recent?: MenuItem[] }) => (
    <GtkPopoverMenuBar menuModel={<GMenu items={fileMenuItems(items, recent)} />} />
);

const buildMenu = (items: { label: string; action: string }[]): Gio.Menu => {
    const menu = Gio.Menu.new();

    for (const item of items) {
        menu.append(item.label, item.action);
    }

    return menu;
};

const MarkupMenu = ({ useMarkup }: { useMarkup: boolean }) => (
    <GtkMenuButton
        label="Menu"
        menuModel={<GMenu items={[{ label: "<b>Open</b>", useMarkup, action: "win.open" }]} />}
    />
);

const callbackAction = () => <GtkCallbackAction callback={() => true} />;

const EntryMenu = ({ menuRef, entry }: { menuRef: RefObject<Gio.Menu | null>; entry: GMenuItemProps }) => (
    <GtkPopoverMenu
        menuModel={
            <GMenu ref={menuRef}>
                <GMenuItem label="Before" />
                <GMenuItem {...entry} />
                <GMenuItem label="After" />
            </GMenu>
        }
    />
);

const renderEntry = async (entry: GMenuItemProps) => {
    const menuRef = createRef<Gio.Menu>();
    const { rerender } = await render(<EntryMenu menuRef={menuRef} entry={entry} />);
    const menu = menuRef.current;

    if (menu === null) {
        throw new Error("The menu was not mounted");
    }

    return {
        menu,
        change: (next: GMenuItemProps) => rerender(<EntryMenu menuRef={menuRef} entry={next} />),
    };
};

const RecentMenu = () => <GMenu items={[{ label: "Recent" }]} />;

const JOB_ACTIONS = (
    <GSimpleActionGroup
        prefix="job"
        actions={["start", "pause", "restart", "stop", "run"].map((name) => (
            <GSimpleAction key={name} name={name} />
        ))}
    />
);

const CardMenu = ({ menuRef, items, flags }: { menuRef: MenuRef; items: MenuItem[]; flags?: Gtk.PopoverMenuFlags }) => (
    <GtkButton label="Card" actionGroups={JOB_ACTIONS}>
        <GtkPopoverMenu
            ref={menuRef}
            flags={flags}
            customChildren={{ calendar: <GtkCalendar /> }}
            menuModel={<GMenu items={[{ section: items }]} />}
        />
    </GtkButton>
);

const cardItems = (column: string, due: MenuItem): MenuItem[] => [
    { label: "Move To", submenu: [{ label: column }] },
    { label: "Assign To", submenu: [{ label: "Ada" }] },
    due,
];

const jobItems = (progress: number, names: string[] = ["Pause", "Restart", "Stop"]): MenuItem[] =>
    names.map((name) => ({ label: `${name} (${String(progress)} %)`, action: `job.${name.toLowerCase()}` }));

const requireMenuItem = (name: string): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name });

const focusMenuItem = async (name: string): Promise<void> => {
    const entry = requireMenuItem(name);

    await act(() => {
        entry.grabFocus();
    });

    expect(entry).toHaveFocus();
};

const itemString = (model: Gio.MenuModel, index: number, attribute: string): string | null => {
    const [text] = model.getItemAttributeValue(index, attribute, null)?.dupString() ?? [null];

    return typeof text === "string" ? text : null;
};

const requireWidget = <T extends Gtk.Widget>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("Expected the widget to be mounted");
    }

    return ref.current;
};

const ThemeMenu = ({
    menuRef,
    selectorRef,
    version,
    hasThemeItem = true,
}: {
    menuRef: MenuRef;
    selectorRef: RefObject<Gtk.Button | null>;
    version: number;
    hasThemeItem?: boolean;
}) => (
    <GtkPopoverMenu
        ref={menuRef}
        menuModel={
            <GMenu
                key={version}
                items={[
                    { section: hasThemeItem ? [{ custom: "theme" }] : [] },
                    { label: "Zoom In", action: "win.zoom-in" },
                ]}
            />
        }
        customChildren={{ theme: <GtkButton ref={selectorRef} label="Theme" /> }}
    />
);

describe("render - Menu items", () => {
    it("renders native menu item elements and replaces keyed snapshots", async () => {
        const menuRef = createRef<Gio.Menu>();

        const ItemMenu = ({ label }: { label: string }) => (
            <GtkPopoverMenu
                menuModel={
                    <GMenu ref={menuRef}>
                        <GMenuItem key={label} label={label} action="win.open" />
                    </GMenu>
                }
            />
        );

        const { rerender, unmount } = await render(<ItemMenu label="Before" />);
        const menu = menuRef.current;

        if (menu === null) {
            throw new Error("The menu was not mounted");
        }

        expect(itemLabel(menu, 0)).toBe("Before");
        expect(itemAction(menu, 0)).toBe("win.open");
        await rerender(<ItemMenu label="After" />);
        expect(menuRef.current).toBe(menu);
        expect(itemLabel(menu, 0)).toBe("After");
        await unmount();
        expect(menu.getNItems()).toBe(0);
    });

    it("moves keyed menu item elements", async () => {
        const menuRef = createRef<Gio.Menu>();

        const KeyedMenu = ({ labels }: { labels: string[] }) => (
            <GtkPopoverMenu
                menuModel={
                    <GMenu ref={menuRef}>
                        {labels.map((label) => (
                            <GMenuItem key={label} label={label} action={`win.${label}`} />
                        ))}
                    </GMenu>
                }
            />
        );

        const { rerender } = await render(<KeyedMenu labels={["a", "b", "c"]} />);
        await rerender(<KeyedMenu labels={["c", "a", "b"]} />);
        const menu = menuRef.current;

        if (menu === null) {
            throw new Error("The menu was not mounted");
        }

        expect([itemLabel(menu, 0), itemLabel(menu, 1), itemLabel(menu, 2)]).toEqual(["c", "a", "b"]);
        expect(itemAction(menu, 0)).toBe("win.c");
    });

    it.each<{ change: string; from: GMenuItemProps; to: GMenuItemProps; attributes: Record<string, unknown> }>([
        {
            change: "label changes",
            from: { label: "Mute", action: "win.mute" },
            to: { label: "Unmute", action: "win.mute" },
            attributes: { label: "Unmute", action: "win.mute" },
        },
        {
            change: "action is added",
            from: { label: "Mute" },
            to: { label: "Mute", action: "win.mute" },
            attributes: { label: "Mute", action: "win.mute" },
        },
        {
            change: "action is removed",
            from: { label: "Mute", action: "win.mute" },
            to: { label: "Mute" },
            attributes: { label: "Mute", action: undefined },
        },
        {
            change: "accelerator is added",
            from: { label: "Mute" },
            to: { label: "Mute", accel: "<Control>m" },
            attributes: { accel: "<Control>m" },
        },
        {
            change: "accelerator changes",
            from: { label: "Mute", accel: "<Control>m" },
            to: { label: "Mute", accel: "<Control>u" },
            attributes: { accel: "<Control>u" },
        },
        {
            change: "accelerator is removed",
            from: { label: "Mute", accel: "<Control>m" },
            to: { label: "Mute" },
            attributes: { accel: undefined },
        },
        {
            change: "icon is added",
            from: { label: "Mute" },
            to: { label: "Mute", icon: "audio-volume-muted-symbolic" },
            attributes: { icon: "audio-volume-muted-symbolic" },
        },
        {
            change: "target is added",
            from: { label: "2×", action: "win.speed" },
            to: { label: "2×", action: "win.speed", target: GLib.Variant.newDouble(2) },
            attributes: { action: "win.speed", target: 2 },
        },
        {
            change: "target changes",
            from: { label: "Next", action: "win.speed", target: GLib.Variant.newDouble(1) },
            to: { label: "Next", action: "win.speed", target: GLib.Variant.newDouble(2) },
            attributes: { action: "win.speed", target: 2 },
        },
        {
            change: "target is removed",
            from: { label: "2×", action: "win.speed", target: GLib.Variant.newDouble(2) },
            to: { label: "2×", action: "win.speed" },
            attributes: { action: "win.speed", target: undefined },
        },
        {
            change: "behavior prop is added",
            from: { label: "Inbox" },
            to: { label: "Inbox", badge: { text: "3" } },
            attributes: { label: "Inbox", "x-badge": "3" },
        },
        {
            change: "behavior prop changes",
            from: { label: "Inbox", badge: { text: "3" } },
            to: { label: "Inbox", badge: { text: "4" } },
            attributes: { label: "Inbox", "x-badge": "4" },
        },
        {
            change: "behavior prop is removed",
            from: { label: "Inbox", badge: { text: "3" } },
            to: { label: "Inbox" },
            attributes: { label: "Inbox", "x-badge": undefined },
        },
    ])("replaces only the entry whose $change", async ({ from, to, attributes }) => {
        const { menu, change } = await renderEntry(from);
        const changes = recordItemsChanged(menu);
        await change(to);

        expect(changes).toEqual([
            [1, 1, 0],
            [1, 0, 1],
        ]);

        for (const [name, value] of Object.entries(attributes)) {
            expect(menu.getItemAttributeValue(1, name, null)?.deepUnpack()).toBe(value);
        }
    });

    it.each<"submenu" | "section">(["submenu", "section"])(
        "adds, replaces and removes the %s of an entry",
        async (link) => {
            const { menu, change } = await renderEntry({ label: "Open" });
            const linkedLabel = () => itemLabel(requireLink(menu.getItemLink(1, link)), 0);
            await change({ label: "Open", [link]: <GMenu items={[{ label: "Today" }]} /> });
            expect(linkedLabel()).toBe("Today");
            await change({ label: "Open", [link]: <GMenu key="older" items={[{ label: "Older" }]} /> });
            expect(linkedLabel()).toBe("Older");
            await change({ label: "Open", [link]: <RecentMenu key="older" /> });
            expect(linkedLabel()).toBe("Recent");
            await change({ label: "Open" });
            expect(menu.getItemLink(1, link)).toBeNull();
        },
    );

    it("replaces an entry when the submenu in a fragment has another key", async () => {
        const drawEntry = (label: string): GMenuItemProps => ({
            label: "Open",
            submenu: (
                <>
                    <GMenu key={label} items={[{ label }]} />
                </>
            ),
        });

        const { menu, change } = await renderEntry(drawEntry("Today"));
        await change(drawEntry("Older"));
        expect(itemLabel(requireLink(submenuAt(menu, 1)), 0)).toBe("Older");
    });

    it("keeps an entry when the items of its submenu change", async () => {
        const { menu, change } = await renderEntry({ label: "Open", submenu: <GMenu items={[{ label: "Today" }]} /> });
        const changes = recordItemsChanged(menu);
        await change({ label: "Open", submenu: <GMenu items={[{ label: "Older" }]} /> });
        expect(changes).toEqual([]);
        expect(itemLabel(requireLink(submenuAt(menu, 1)), 0)).toBe("Older");
    });

    it("keeps an entry when its target becomes an equal variant", async () => {
        const drawEntry = (): GMenuItemProps => ({ action: "win.speed", target: GLib.Variant.newDouble(2) });
        const { menu, change } = await renderEntry(drawEntry());
        const changes = recordItemsChanged(menu);
        await change(drawEntry());
        expect(changes).toEqual([]);
    });

    it.each<{ form: string; draw: (name: string) => ReactElement }>([
        { form: "element", draw: (name) => <GThemedIcon name={name} /> },
        {
            form: "fragment",
            draw: (name) => (
                <>
                    <GThemedIcon name={name} />
                </>
            ),
        },
    ])("replaces an entry when the $form that a behavior attaches to it changes", async ({ draw }) => {
        const { menu, change } = await renderEntry({ emblem: draw("mail-read") });
        const icon = () => menu.getItemAttributeValue(1, Gio.MENU_ATTRIBUTE_ICON, null)?.print(false);
        const changes = recordItemsChanged(menu);
        expect(icon()).toContain("mail-read");
        await change({ emblem: draw("mail-read") });
        expect(changes).toEqual([]);
        await change({ emblem: draw("mail-unread") });
        expect(icon()).toContain("mail-unread");
        await change({});
        expect(icon()).toBeUndefined();
    });

    it("replaces an entry when the child that a behavior attaches to it changes", async () => {
        const { menu, change } = await renderEntry({ label: "Open" });
        await change({ label: "Open", children: <GMenu items={[{ label: "Today" }]} /> });
        expect(itemLabel(requireLink(submenuAt(menu, 1)), 0)).toBe("Today");
        await change({ label: "Open" });
        expect(submenuAt(menu, 1)).toBeNull();
    });

    it("keeps an entry when the props of its behaviors are equal", async () => {
        const drawEntry = (): GMenuItemProps => ({
            badge: { text: "3", format: (text) => text },
            emblem: <GThemedIcon name="mail-read" />,
        });

        const { menu, change } = await renderEntry(drawEntry());
        const changes = recordItemsChanged(menu);
        await change(drawEntry());
        expect(changes).toEqual([]);
    });

    it.each<"submenu" | "section">(["submenu", "section"])(
        "adds, replaces and removes an existing model as the %s of an entry",
        async (link) => {
            const { menu, change } = await renderEntry({ label: "Open", [link]: <RecentMenu /> });
            const today = buildMenu([{ label: "Today", action: "win.today" }]);
            const older = buildMenu([{ label: "Older", action: "win.older" }]);
            await change({ label: "Open", [link]: today });
            expect(menu.getItemLink(1, link)).toBe(today);
            await change({ label: "Open", [link]: older });
            expect(menu.getItemLink(1, link)).toBe(older);
            await change({ label: "Open" });
            expect(menu.getItemLink(1, link)).toBeNull();
            expect([today.getNItems(), older.getNItems()]).toEqual([1, 1]);
        },
    );

    it("keeps the section of an existing model when keyed entries change order", async () => {
        const menuRef = createRef<Gio.Menu>();
        const spelling = buildMenu([{ label: "Correct", action: "win.correct" }]);

        const EditorMenu = ({ labels }: { labels: string[] }) => (
            <GtkTextView
                extraMenu={
                    <GMenu ref={menuRef}>
                        <GMenuItem section={spelling} />
                        {labels.map((label) => (
                            <GMenuItem key={label} label={label} />
                        ))}
                    </GMenu>
                }
            />
        );

        const { rerender } = await render(<EditorMenu labels={["Cut", "Copy"]} />);
        await rerender(<EditorMenu labels={["Copy", "Cut"]} />);
        const menu = requireLink(menuRef.current);
        expect(sectionAt(menu, 0)).toBe(spelling);
        expect([itemLabel(menu, 1), itemLabel(menu, 2)]).toEqual(["Copy", "Cut"]);
    });

    it("adds a menu item with a label and detailed action", async () => {
        const model = await renderPopoverMenu([{ label: "Item 1", action: "win.item1" }]);
        expect(model.getNItems()).toBe(1);
        expect(itemLabel(model, 0)).toBe("Item 1");
        expect(itemAction(model, 0)).toBe("win.item1");
    });

    it("writes the action and target of each detailed action form", async () => {
        const apostrophe = GLib.Variant.newString("Bob's notes.md");

        const cases: [string, GLib.Variant | null][] = [
            ["win.open", null],
            ["win.open::todo.md", GLib.Variant.newString("todo.md")],
            ["win.open('todo.md')", GLib.Variant.newString("todo.md")],
            ["win.open(42)", GLib.Variant.newInt32(42)],
            [Gio.Action.printDetailedName("win.open", apostrophe), apostrophe],
        ];

        const model = await renderPopoverMenu(cases.map(([action]) => ({ label: action, action })));

        for (const [index, [, target]] of cases.entries()) {
            expect(itemAction(model, index)).toBe("win.open");
            expect(itemTarget(model, index)).toBe(target?.print(true) ?? null);
        }
    });

    it("writes a given target in place of the one in the action", async () => {
        const model = await renderPopoverMenu([
            { label: "Plain", action: "win.open", target: GLib.Variant.newString("todo.md") },
            { label: "Detailed", action: "win.open('notes.md')", target: GLib.Variant.newString("todo.md") },
            { label: "Without", action: "win.open('notes.md')", target: null },
        ]);

        expect([0, 1, 2].map((index) => itemAction(model, index))).toEqual(["win.open", "win.open", "win.open"]);
        expect([0, 1, 2].map((index) => itemTarget(model, index))).toEqual(["'todo.md'", "'todo.md'", "'notes.md'"]);
    });

    it("rejects a detailed action name GLib cannot parse", async () => {
        await expect(
            renderPopoverMenu([{ label: "Bob's notes.md", action: "win.open('Bob's notes.md')" }]),
        ).rejects.toThrow();
    });

    it("appends items in array order and re-snapshots on change", async () => {
        const model = await renderItemListTransition(
            ["Item 1", "Item 2"],
            ["Item 1", "Item 2", "Item 3"],
            (initial) => {
                expect(initial.getNItems()).toBe(2);
            },
        );

        expect(model.getNItems()).toBe(3);
        expect(itemLabel(model, 2)).toBe("Item 3");
    });

    it("places a new item at its array position, not the end", async () => {
        const model = await renderItemListTransition(["A", "C"], ["A", "B", "C"]);
        expect(model.getNItems()).toBe(3);
        expect(itemLabel(model, 0)).toBe("A");
        expect(itemLabel(model, 1)).toBe("B");
        expect(itemLabel(model, 2)).toBe("C");
    });

    it("reflects a reordered items array", async () => {
        const model = await renderItemListTransition(["A", "B", "C"], ["C", "A", "B"]);
        expect([itemLabel(model, 0), itemLabel(model, 1), itemLabel(model, 2)]).toEqual(["C", "A", "B"]);
    });
});

describe("render - Menu item markup", () => {
    it("renders the markup of a menu item", async () => {
        await render(
            <GtkPopoverMenuBar
                menuModel={
                    <GMenu
                        items={[
                            { label: "File", submenu: [{ label: "<b>Open</b>", useMarkup: true, action: "app.open" }] },
                        ]}
                    />
                }
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "File" }));
        expect(screen.getByText("Open")).toBeVisible();
    });

    it("shows the tags as text again when useMarkup becomes false", async () => {
        const { rerender } = await render(<MarkupMenu useMarkup={true} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        expect(screen.getByText("Open")).toBeVisible();
        await rerender(<MarkupMenu useMarkup={false} />);
        expect(screen.getByText("<b>Open</b>")).toBeVisible();
        expect(screen.queryByText("Open")).toBeNull();
    });
});

describe("render - Menu item updates", () => {
    it("updates a label when its entry changes", async () => {
        const ref = createRef<Gtk.PopoverMenu>();
        const { rerender } = await render(<LabeledItemApp menuRef={ref} label="Initial" />);
        const menu = ref.current;
        const model = requireModel(menu);
        expect(itemLabel(model, 0)).toBe("Initial");
        await rerender(<LabeledItemApp menuRef={ref} label="Updated" />);
        expect(ref.current).toBe(menu);
        expect(requireModel(ref.current)).toBe(model);
        expect(itemLabel(model, 0)).toBe("Updated");
    });

    it("removes an item when it leaves the items array", async () => {
        const ref = createRef<Gtk.PopoverMenu>();
        const { rerender } = await render(<RemovableItemApp menuRef={ref} shouldShowItem={true} />);
        const menu = ref.current;
        const model = requireModel(menu);
        expect(model.getNItems()).toBe(1);
        await rerender(<RemovableItemApp menuRef={ref} shouldShowItem={false} />);
        expect(ref.current).toBe(menu);
        expect(requireModel(ref.current)).toBe(model);
        expect(model.getNItems()).toBe(0);
    });
});

describe("render - Menu sections", () => {
    it("links a section entry's items as a section", async () => {
        const model = await renderPopoverMenu([
            {
                section: [
                    { label: "Section Item 1", action: "win.s1" },
                    { label: "Section Item 2", action: "win.s2" },
                ],
            },
        ]);

        expect(model.getNItems()).toBe(1);
        const section = requireLink(sectionAt(model, 0));
        expect(section.getNItems()).toBe(2);
        expect(itemLabel(section, 0)).toBe("Section Item 1");
        expect(itemLabel(section, 1)).toBe("Section Item 2");
    });

    it("keeps a section header label on the linking item", async () => {
        const model = await renderPopoverMenu([
            { label: "Section Title", section: [{ label: "Item", action: "win.i" }] },
        ]);

        expect(itemLabel(model, 0)).toBe("Section Title");
        expect(requireLink(sectionAt(model, 0)).getNItems()).toBe(1);
    });

    it("links an existing model as a section or submenu", async () => {
        const spelling = buildMenu([{ label: "Correct", action: "win.correct" }]);
        const languages = buildMenu([{ label: "English", action: "win.english" }]);

        const model = await renderPopoverMenu([
            { label: "Insert Sketch…", action: "win.insert" },
            { section: spelling },
            { label: "Languages", submenu: languages },
        ]);

        expect(sectionAt(model, 1)).toBe(spelling);
        expect(submenuAt(model, 2)).toBe(languages);
    });
});

describe("render - Menu change notification", () => {
    it("emits no items-changed when rerendered with structurally equal entries", async () => {
        const { ref, rerender } = await setupDeepMenu();
        const model = requireModel(ref.current);
        const notifications = observeItemsChanged(model);
        await rerender(<DeepMenuApp menuRef={ref} quitLabel="Quit" />);
        expect(notifications.count).toBe(0);
        expect(model.getNItems()).toBe(3);
    });

    it("replaces a changed entry without reinserting its siblings", async () => {
        const ref = createRef<Gtk.PopoverMenu>();
        const { rerender } = await render(<ItemListApp menuRef={ref} items={["Open", "Save", "Quit"]} />);
        const model = requireModel(ref.current);
        const changes = recordItemsChanged(model);
        await rerender(<ItemListApp menuRef={ref} items={["Open", "Save As", "Quit"]} />);

        expect(changes).toEqual([
            [1, 1, 0],
            [1, 0, 1],
        ]);

        expect(itemLabel(model, 1)).toBe("Save As");
    });

    it("replaces only the entry whose target or existing model changes", async () => {
        const ref = createRef<Gtk.PopoverMenu>();
        const spelling = buildMenu([{ label: "Correct", action: "win.correct" }]);

        const drawItems = (speed: number, section: Gio.MenuModel): MenuItem[] => [
            { label: "Open", action: "win.open" },
            { label: "Next", action: "win.speed", target: GLib.Variant.newDouble(speed) },
            { section },
        ];

        const draw = (items: MenuItem[]) => <GtkPopoverMenu ref={ref} menuModel={<GMenu items={items} />} />;
        const { rerender } = await render(draw(drawItems(1, spelling)));
        const model = requireModel(ref.current);
        const changes = recordItemsChanged(model);
        await rerender(draw(drawItems(1, spelling)));
        expect(changes.splice(0)).toEqual([]);
        await rerender(draw(drawItems(2, spelling)));
        expect(itemTarget(model, 1)).toBe("2.0");

        expect(changes.splice(0)).toEqual([
            [1, 1, 0],
            [1, 0, 1],
        ]);

        const other = buildMenu([{ label: "Ignore", action: "win.ignore" }]);
        await rerender(draw(drawItems(2, other)));
        expect(sectionAt(model, 2)).toBe(other);

        expect(changes).toEqual([
            [2, 1, 0],
            [2, 0, 1],
        ]);
    });

    it.each([
        { change: "adds an entry before", from: ["Open", "Quit"], to: ["New", "Open", "Quit"], changes: [[0, 0, 1]] },
        {
            change: "removes an entry before",
            from: ["New", "Open", "Quit"],
            to: ["Open", "Quit"],
            changes: [[0, 1, 0]],
        },
        {
            change: "adds a repeated entry to",
            from: ["Open", "Quit"],
            to: ["Open", "Quit", "Open"],
            changes: [[2, 0, 1]],
        },
        {
            change: "moves an entry past",
            from: ["Open", "Save", "Quit"],
            to: ["Save", "Open", "Quit"],
            changes: [
                [0, 1, 0],
                [1, 0, 1],
            ],
        },
    ])("$change the others without reinserting them", async ({ from, to, changes }) => {
        const ref = createRef<Gtk.PopoverMenu>();
        const { rerender } = await render(<ItemListApp menuRef={ref} items={from} />);
        const model = requireModel(ref.current);
        const recorded = recordItemsChanged(model);
        await rerender(<ItemListApp menuRef={ref} items={to} />);
        expect(recorded).toEqual(changes);
        expect(to.map((_, index) => itemLabel(model, index))).toEqual(to);
    });

    it.each([
        { place: "submenu", grown: { items: [{ label: "New" }] } },
        { place: "section", grown: { recent: [{ label: "New" }] } },
    ])("keeps an open menu open when its $place gains an entry", async ({ grown }) => {
        const { rerender } = await render(<FileMenuBar />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "File" }));
        const entry = screen.getByText("Open");
        expect(entry).toBeVisible();
        await rerender(<FileMenuBar {...grown} />);
        expect(screen.getByText("Open")).toBe(entry);
        expect(entry).toBeVisible();
        expect(await screen.findByText("New")).toBeVisible();
    });

    it.each<{ change: string; from: MenuItem[]; to: MenuItem[] }>([
        {
            change: "another submenu changes",
            from: cardItems("Backlog", { label: "Due Date", submenu: [{ label: "Tomorrow" }] }),
            to: cardItems("Ideas", { label: "Due Date", submenu: [{ label: "Tomorrow" }] }),
        },
        {
            change: "another submenu changes beside a custom item",
            from: cardItems("Backlog", { label: "Due Date", submenu: [{ custom: "calendar" }] }),
            to: cardItems("Ideas", { label: "Due Date", submenu: [{ custom: "calendar" }] }),
        },
        {
            change: "an entry that holds a custom item changes",
            from: cardItems("Backlog", { label: "Due Friday", submenu: [{ custom: "calendar" }] }),
            to: cardItems("Backlog", { label: "Due Monday", submenu: [{ custom: "calendar" }] }),
        },
    ])("keeps the submenu of a section open when $change", async ({ from, to }) => {
        const ref = createRef<Gtk.PopoverMenu>();
        const { rerender } = await render(<CardMenu menuRef={ref} items={from} />);
        ref.current?.setProperty("visible-submenu", "Assign To");
        await rerender(<CardMenu menuRef={ref} items={to} />);
        expect(ref.current?.visibleSubmenu).toBe("Assign To");
    });

    it.each([
        { place: "the open submenu", entry: "Assign To", keys: "{Enter}", next: "Ada" },
        { place: "the menu", entry: "Due Friday", keys: "", next: "Move To" },
    ])("keeps the focus in $place when an entry that holds a custom item changes", async ({ entry, keys, next }) => {
        const ref = createRef<Gtk.PopoverMenu>();
        const items = (label: string) => cardItems("Backlog", { label, submenu: [{ custom: "calendar" }] });
        const { rerender } = await render(<CardMenu menuRef={ref} items={items("Due Friday")} />);
        await act(() => ref.current?.popup());
        const item = screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: entry });
        await act(() => item.grabFocus());
        await userEvent.keyboard(item, keys);
        await rerender(<CardMenu menuRef={ref} items={items("Due Monday")} />);
        const focus = ref.current?.getRoot()?.getFocus() ?? null;

        if (focus === null) {
            throw new Error("The menu lost the focus");
        }

        await userEvent.keyboard(focus, "{ArrowDown}");
        expect(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: next })).toHaveFocus();
    });

    it.each([
        { kind: "plain entries", due: { label: "Due Date" } },
        { kind: "a custom item", due: { label: "Due Date", submenu: [{ custom: "calendar" }] } },
    ])("keeps the open submenu and its focus when the heading of a section with $kind changes", async ({ due }) => {
        const ref = createRef<Gtk.PopoverMenu>();

        const Card = ({ heading }: { heading: string }) => (
            <GtkButton label="Card">
                <GtkPopoverMenu
                    ref={ref}
                    customChildren={{ calendar: <GtkCalendar /> }}
                    menuModel={<GMenu items={[{ label: heading, section: cardItems("Backlog", due) }]} />}
                />
            </GtkButton>
        );

        const { rerender } = await render(<Card heading="1 card" />);
        await act(() => ref.current?.popup());
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Move To" }));
        await rerender(<Card heading="2 cards" />);
        expect(itemLabel(requireModel(ref.current), 0)).toBe("2 cards");
        expect(ref.current?.visibleSubmenu).toBe("Move To");
        const focus = ref.current?.getRoot()?.getFocus() ?? null;

        if (focus === null) {
            throw new Error("The menu lost the focus");
        }

        await userEvent.keyboard(focus, "{ArrowDown}");
        expect(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Backlog" })).toHaveFocus();
    });

    it.each<{ change: string; items: (zoom: string) => MenuItem[] }>([
        {
            change: "a section of it",
            items: (zoom) => [
                { label: "File", submenu: [{ label: "Open" }, { label: zoom, section: [{ custom: "calendar" }] }] },
            ],
        },
        {
            change: "another entry of the bar",
            items: (zoom) => [
                { label: "File", submenu: [{ label: "Open" }] },
                { label: zoom, submenu: [{ custom: "calendar" }] },
            ],
        },
    ])("keeps the open menu of a menu bar when $change that holds a custom item changes", async ({ items }) => {
        const barRef = createRef<Gtk.PopoverMenuBar>();
        const calendarRef = createRef<Gtk.Calendar>();

        const Bar = ({ zoom }: { zoom: string }) => (
            <GtkPopoverMenuBar
                ref={barRef}
                customChildren={{ calendar: <GtkCalendar ref={calendarRef} /> }}
                menuModel={<GMenu items={items(zoom)} />}
            />
        );

        const { rerender } = await render(<Bar zoom="100%" />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "File" }));
        await rerender(<Bar zoom="110%" />);
        expect(screen.getByText("Open")).toBeVisible();
        expect(screen.queryByText("110%")).not.toBeNull();
        expect(requireWidget(calendarRef).isAncestor(requireWidget(barRef))).toBe(true);
    });

    it.each<{ change: string; items: (text: string) => MenuItem[] }>([
        {
            change: "an entry that holds a custom item",
            items: (text) => [
                { label: "Recent", submenu: [{ label: "Notes" }] },
                { label: text, section: [{ custom: "calendar" }] },
            ],
        },
        {
            change: "the heading of its section",
            items: (text) => [{ label: text, section: [{ label: "Recent", submenu: [{ label: "Notes" }] }] }],
        },
    ])("keeps the nested submenu of a menu bar and its focus when $change changes", async ({ items }) => {
        const Bar = ({ text }: { text: string }) => (
            <GtkPopoverMenuBar
                customChildren={{ calendar: <GtkCalendar /> }}
                menuModel={<GMenu items={[{ label: "File", submenu: items(text) }]} />}
            />
        );

        const { rerender } = await render(<Bar text="100%" />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "File" }));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Recent" }));
        await rerender(<Bar text="110%" />);
        expect(screen.queryByText("110%")).not.toBeNull();
        const entry = screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Notes" });
        expect(entry).toBeVisible();
        expect(entry).toHaveFocus();
    });

    it.each<{ change: string; focused: string; from: MenuItem[]; to: MenuItem[]; kept: string }>([
        {
            change: "every label changes",
            focused: "Restart (10 %)",
            from: jobItems(10),
            to: jobItems(11),
            kept: "Restart (11 %)",
        },
        {
            change: "every label changes and an entry is added before it",
            focused: "Restart (10 %)",
            from: jobItems(10),
            to: jobItems(11, ["Start", "Pause", "Restart", "Stop"]),
            kept: "Restart (11 %)",
        },
        {
            change: "every label changes in entries with the same action",
            focused: "Restart (10 %)",
            from: jobItems(10).map((item) => ({ ...item, action: "job.run" })),
            to: jobItems(11).map((item) => ({ ...item, action: "job.run" })),
            kept: "Restart (11 %)",
        },
        {
            change: "every action changes",
            focused: "Restart",
            from: ["Pause", "Restart", "Stop"].map((label) => ({ label, action: "job.run" })),
            to: ["Resume", "Pause", "Restart", "Stop"].map((label) => ({ label, action: "job.start" })),
            kept: "Restart",
        },
        {
            change: "every label with a mnemonic changes",
            focused: "Restart (10 %)",
            from: jobItems(10).map((item) => ({ ...item, label: `_${String(item.label)}` })),
            to: jobItems(11).map((item) => ({ ...item, label: `_${String(item.label)}` })),
            kept: "Restart (11 %)",
        },
        {
            change: "every label with markup changes",
            focused: "Restart (10 %)",
            from: jobItems(10).map((item) => ({ ...item, label: `<b>${String(item.label)}</b>`, useMarkup: true })),
            to: jobItems(11).map((item) => ({ ...item, label: `<b>${String(item.label)}</b>`, useMarkup: true })),
            kept: "Restart (11 %)",
        },
        {
            change: "every label and the heading of its section change",
            focused: "Restart (10 %)",
            from: [{ label: "Open" }, { label: "Job 1", section: jobItems(10) }],
            to: [{ label: "Show" }, { label: "Job 2", section: jobItems(11) }],
            kept: "Restart (11 %)",
        },
        {
            change: "an entry beside a custom item changes with every label",
            focused: "Restart (10 %)",
            from: [{ label: "Due Friday", submenu: [{ custom: "calendar" }] }, ...jobItems(10)],
            to: [{ label: "Due Monday", submenu: [{ custom: "calendar" }] }, ...jobItems(11)],
            kept: "Restart (11 %)",
        },
        {
            change: "an entry beside a custom item changes",
            focused: "Restart (10 %)",
            from: [{ label: "Due Friday", submenu: [{ custom: "calendar" }] }, ...jobItems(10)],
            to: [{ label: "Due Monday", submenu: [{ custom: "calendar" }] }, ...jobItems(10)],
            kept: "Restart (10 %)",
        },
    ])("keeps the focus on an entry when $change", async ({ focused, from, to, kept }) => {
        const ref = createRef<Gtk.PopoverMenu>();
        const { rerender } = await render(<CardMenu menuRef={ref} items={from} />);
        await act(() => ref.current?.popup());
        await focusMenuItem(focused);
        await rerender(<CardMenu menuRef={ref} items={to} />);
        expect(requireMenuItem(kept)).toHaveFocus();
    });

    it.each([
        { removed: "an entry", focused: "Restart (10 %)", names: ["Pause", "Stop"], next: "Stop (11 %)" },
        { removed: "the last entry", focused: "Stop (10 %)", names: ["Pause", "Restart"], next: "Restart (11 %)" },
    ])("moves the focus to the closest entry when $removed goes", async ({ focused, names, next }) => {
        const ref = createRef<Gtk.PopoverMenu>();
        const { rerender } = await render(<CardMenu menuRef={ref} items={jobItems(10)} />);
        await act(() => ref.current?.popup());
        await focusMenuItem(focused);
        await rerender(<CardMenu menuRef={ref} items={jobItems(11, names)} />);
        expect(requireMenuItem(next)).toHaveFocus();
    });

    it.each([
        { menu: "a sliding submenu", flags: Gtk.PopoverMenuFlags.SLIDING, label: "Job", page: "Job" },
        { menu: "a submenu with a mnemonic", flags: Gtk.PopoverMenuFlags.SLIDING, label: "_Job", page: "_Job" },
        { menu: "a nested submenu", flags: Gtk.PopoverMenuFlags.NESTED, label: "Job", page: "main" },
    ])("keeps the focus on an entry of $menu when every label changes", async ({ flags, label, page }) => {
        const ref = createRef<Gtk.PopoverMenu>();

        const items = (progress: number): MenuItem[] => [
            { label: `Open ${String(progress)}` },
            { label, icon: `job-${String(progress)}`, submenu: jobItems(progress) },
        ];

        const { rerender } = await render(<CardMenu menuRef={ref} flags={flags} items={items(10)} />);
        await act(() => ref.current?.popup());
        await userEvent.click(requireMenuItem("Job"));
        await focusMenuItem("Restart (10 %)");
        await rerender(<CardMenu menuRef={ref} flags={flags} items={items(11)} />);
        expect(ref.current?.visibleSubmenu).toBe(page);
        expect(requireMenuItem("Restart (11 %)")).toHaveFocus();
    });

    it("moves the focus to the first entry when the open submenu goes", async () => {
        const ref = createRef<Gtk.PopoverMenu>();
        const items: MenuItem[] = [{ label: "Open" }, { label: "Job", submenu: jobItems(10) }, { label: "Close" }];
        const { rerender } = await render(<CardMenu menuRef={ref} items={items} />);
        await act(() => ref.current?.popup());
        await userEvent.click(requireMenuItem("Job"));
        await focusMenuItem("Restart (10 %)");
        await rerender(<CardMenu menuRef={ref} items={items.filter(({ label }) => label !== "Job")} />);
        expect(requireMenuItem("Open")).toHaveFocus();
    });

    it("keeps the focus in a custom item when an entry that holds one changes", async () => {
        const ref = createRef<Gtk.PopoverMenu>();
        const items = (label: string): MenuItem[] => [{ label: "Open" }, { label, section: [{ custom: "note" }] }];

        const Card = ({ label }: { label: string }) => (
            <GtkButton label="Card">
                <GtkPopoverMenu
                    ref={ref}
                    customChildren={{ note: <GtkText accessibleLabel="Note" /> }}
                    menuModel={<GMenu items={items(label)} />}
                />
            </GtkButton>
        );

        const { rerender } = await render(<Card label="Friday" />);
        await act(() => ref.current?.popup());
        const note = screen.getByLabelText("Note");
        await act(() => note.grabFocus());
        await rerender(<Card label="Monday" />);
        expect(note).toHaveFocus();
    });

    it("runs the entry that has the focus when two renders in a row change the entries", async () => {
        const run: string[] = [];
        const names = ["Pause", "Restart", "Stop"];

        const Job = ({ progress }: { progress: number[] }) => (
            <GtkBox
                actionGroups={
                    <GSimpleActionGroup
                        prefix="job"
                        actions={names.map((name) => (
                            <GSimpleAction
                                key={name}
                                name={name.toLowerCase()}
                                onActivate={() => {
                                    run.push(name);
                                }}
                            />
                        ))}
                    />
                }
            >
                <GtkMenuButton
                    label="Job"
                    menuModel={
                        <GMenu items={progress.flatMap((value, index) => jobItems(value).slice(index, index + 1))} />
                    }
                />
            </GtkBox>
        );

        const { rerender } = await render(<Job progress={[10, 10, 10]} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Job" }));
        await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Pause (10 %)" });
        await userEvent.keyboard("{ArrowDown}");
        expect(requireMenuItem("Restart (10 %)")).toHaveFocus();

        await act(() => {
            void rerender(<Job progress={[11, 10, 10]} />);
            void rerender(<Job progress={[11, 11, 10]} />);
        });

        await userEvent.keyboard("{Enter}");
        expect(run).toEqual(["Restart"]);
    });

    it("shows the submenu the app asks for when the heading of its section changes too", async () => {
        const ref = createRef<Gtk.PopoverMenu>();

        const Card = ({ heading, submenu }: { heading: string; submenu: string }) => (
            <GtkButton label="Card">
                <GtkPopoverMenu
                    ref={ref}
                    visibleSubmenu={submenu}
                    menuModel={
                        <GMenu items={[{ label: heading, section: cardItems("Backlog", { label: "Due Date" }) }]} />
                    }
                />
            </GtkButton>
        );

        const { rerender } = await render(<Card heading="1 card" submenu="main" />);
        await act(() => ref.current?.popup());
        await rerender(<Card heading="1 card" submenu="Move To" />);
        await rerender(<Card heading="2 cards" submenu="Assign To" />);
        expect(ref.current?.visibleSubmenu).toBe("Assign To");
    });

    it("applies and notifies a change arriving after an unchanged rerender", async () => {
        const { ref, rerender } = await setupDeepMenu();
        await rerender(<DeepMenuApp menuRef={ref} quitLabel="Quit" />);
        const section = requireLink(sectionAt(requireModel(ref.current), 2));
        const notifications = observeItemsChanged(section);
        await rerender(<DeepMenuApp menuRef={ref} quitLabel="Exit" />);
        expect(notifications.count).toBeGreaterThan(0);
        expect(itemLabel(section, 0)).toBe("Exit");
    });
});

describe("render - Elements without a menu", () => {
    it("creates no menu when they unmount", async () => {
        const created = vi.fn();
        const MenuModel = Object.getPrototypeOf(Gio.Menu) as typeof Gio.MenuModel;

        class CountedMenuModel extends MenuModel {
            constructor(props?: GObject.ObjectConstructorProps) {
                super(props);
                created();
            }
        }

        const { rerender } = await render(
            <GtkBox>
                <GtkLabel label="Total" />
            </GtkBox>,
        );

        Object.setPrototypeOf(Gio.Menu, CountedMenuModel);

        onTestFinished(() => {
            Object.setPrototypeOf(Gio.Menu, MenuModel);
        });

        await rerender(<GtkBox />);
        expect(screen.queryByText("Total")).toBeNull();
        expect(created).not.toHaveBeenCalled();
    });
});

describe("render - Menu submenus", () => {
    it("links a submenu entry's items as a submenu", async () => {
        const ref = createRef<Gtk.PopoverMenuBar>();
        await render(<GtkPopoverMenuBar ref={ref} menuModel={<GMenu items={FILE_SUBMENU_ITEMS} />} />);
        const model = requireModel(ref.current);
        expect(model.getNItems()).toBe(1);
        expect(itemLabel(model, 0)).toBe("File");
        const submenu = requireLink(submenuAt(model, 0));
        expect(submenu.getNItems()).toBe(2);
        expect(itemLabel(submenu, 0)).toBe("New");
        expect(itemLabel(submenu, 1)).toBe("Open");
    });

    it("supports nested submenus", async () => {
        const model = await renderPopoverMenu(NESTED_SUBMENU_ITEMS);
        const file = requireLink(submenuAt(model, 0));
        expect(file.getNItems()).toBe(1);
        expect(itemLabel(file, 0)).toBe("Recent");
        const recent = requireLink(submenuAt(file, 0));
        expect(recent.getNItems()).toBe(2);
        expect(itemLabel(recent, 0)).toBe("File 1");
        expect(itemLabel(recent, 1)).toBe("File 2");
    });

    it("adds items to a submenu when its entries grow", async () => {
        const ref = createRef<Gtk.PopoverMenu>();
        const { rerender } = await render(<GrowingSubmenuApp menuRef={ref} hasExtraItem={false} />);
        const menu = ref.current;
        const model = requireModel(menu);
        const submenu = requireLink(submenuAt(model, 0));
        expect(submenu.getNItems()).toBe(1);
        expect(itemLabel(submenu, 0)).toBe("Cut");
        await rerender(<GrowingSubmenuApp menuRef={ref} hasExtraItem={true} />);
        expect(ref.current).toBe(menu);
        expect(requireModel(ref.current)).toBe(model);
        const grownSubmenu = requireLink(submenuAt(model, 0));
        expect(grownSubmenu.getNItems()).toBe(2);
        expect([itemLabel(grownSubmenu, 0), itemLabel(grownSubmenu, 1)]).toEqual(["Cut", "Copy"]);
    });
});

describe("render - PopoverMenu widget integration", () => {
    it("creates a PopoverMenu widget", async () => {
        const ref = createRef<Gtk.PopoverMenu>();
        await render(<GtkPopoverMenu ref={ref} />);
        expect(ref.current).not.toBeNull();
    });

    it("installs the menuModel on a PopoverMenu", async () => {
        const ref = createRef<Gtk.PopoverMenu>();

        await render(
            <GtkPopoverMenu
                ref={ref}
                menuModel={buildMenu([
                    { label: "Item 1", action: "win.item1" },
                    { label: "Item 2", action: "win.item2" },
                ])}
            />,
        );

        expect(ref.current?.getMenuModel()?.getNItems()).toBe(2);
    });

    it("installs the menuModel on a MenuButton", async () => {
        const ref = createRef<Gtk.MenuButton>();

        await render(
            <GtkMenuButton
                ref={ref}
                menuModel={buildMenu([
                    { label: "Option 1", action: "win.opt1" },
                    { label: "Option 2", action: "win.opt2" },
                ])}
            />,
        );

        expect(ref.current?.getMenuModel()?.getNItems()).toBe(2);
    });
});

describe("render - PopoverMenu in a widget that allocates its own children", () => {
    const SECTIONS: MenuItem[] = [
        {
            section: [
                { label: "Undo", action: "win.undo" },
                { label: "Redo", action: "win.redo" },
            ],
        },
        {
            section: [
                { label: "Cut", action: "win.cut" },
                { label: "Copy", action: "win.copy" },
            ],
        },
        { section: [{ label: "Select All", action: "win.all" }] },
    ];

    it.each([
        ["GtkText", (menu: ReactNode) => <GtkText valign={Gtk.Align.START}>{menu}</GtkText>],
        ["GtkTextView", (menu: ReactNode) => <GtkTextView heightRequest={40}>{menu}</GtkTextView>],
    ])("opens a menu in a %s at its full height each time", async (_name, field) => {
        const menuRef = createRef<Gtk.PopoverMenu>();

        const view = (isOpen: boolean) =>
            field(
                isOpen && (
                    <GtkPopoverMenu ref={menuRef} visible autohide={false} menuModel={<GMenu items={SECTIONS} />} />
                ),
            );

        const { rerender } = await render(view(false));

        for (let opening = 0; opening < 3; opening++) {
            await rerender(view(true));

            await waitFor(() => {
                expect(menuRef.current?.getMapped()).toBe(true);
            });

            await waitFor(() => {
                const menu = menuRef.current;
                const [, natural] = menu?.measure(Gtk.Orientation.VERTICAL, -1) ?? [];
                expect(menu?.getHeight()).toBe(natural);
            });

            await rerender(view(false));
        }
    });
});

describe("render - PopoverMenu actions", () => {
    it("invokes a GSimpleAction referenced by a menu item", async () => {
        let activationCount = 0;

        const onActivate = (): void => {
            activationCount += 1;
        };

        await render(
            <GtkApplication applicationId={uniqueAppId()} flags={APP_FLAGS}>
                <GtkApplicationWindow actions={<GSimpleAction name="click" onActivate={onActivate} />}>
                    <GtkMenuButton
                        label="Actions"
                        menuModel={<GMenu items={[{ label: "Click Me", action: "win.click" }]} />}
                    />
                </GtkApplicationWindow>
            </GtkApplication>,
            { container: rootElement },
        );

        expect(activationCount).toBe(0);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Actions" }));
        const item = await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Click Me" });
        expect(item).toBeEnabled();
        await userEvent.click(item);
        expect(activationCount).toBe(1);
    });

    it.each([
        { type: "number", target: () => GLib.Variant.newDouble(2) },
        { type: "string", target: () => GLib.Variant.newString("Bob's notes.md") },
        { type: "tuple", target: () => new GLib.Variant("(is)", [2, "todo.md"]) },
    ])("activates an action with the $type target of a menu item", async ({ target }) => {
        const parameters: unknown[] = [];

        await render(
            <GtkApplication applicationId={uniqueAppId()} flags={APP_FLAGS}>
                <GtkApplicationWindow
                    actions={
                        <GSimpleAction
                            name="choose"
                            parameterType={target().getType()}
                            onActivate={(parameter) => {
                                parameters.push(parameter?.deepUnpack());
                            }}
                        />
                    }
                >
                    <GtkMenuButton
                        label="Actions"
                        menuModel={<GMenu items={[{ label: "Choose", action: "win.choose", target: target() }]} />}
                    />
                </GtkApplicationWindow>
            </GtkApplication>,
            { container: rootElement },
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Actions" }));
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Choose" }));
        expect(parameters).toEqual([target().deepUnpack()]);
    });

    it("activates an entry of an existing model shown as a section", async () => {
        const corrections: unknown[] = [];
        const spelling = buildMenu([{ label: "Correct", action: "win.correct" }]);

        await render(
            <GtkApplication applicationId={uniqueAppId()} flags={APP_FLAGS}>
                <GtkApplicationWindow
                    actions={<GSimpleAction name="correct" onActivate={() => corrections.push("correct")} />}
                >
                    <GtkMenuButton label="Actions" menuModel={<GMenu items={[{ section: spelling }]} />} />
                </GtkApplicationWindow>
            </GtkApplication>,
            { container: rootElement },
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Actions" }));
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Correct" }));
        expect(corrections).toEqual(["correct"]);
    });

    it("invokes actions a window adds with addActionEntries", async () => {
        const windowRef = createRef<Gtk.ApplicationWindow>();
        const calls: unknown[] = [];

        await render(
            <GtkApplication applicationId={uniqueAppId()} flags={APP_FLAGS}>
                <GtkApplicationWindow ref={windowRef}>
                    <GtkMenuButton
                        label="Actions"
                        menuModel={
                            <GMenu
                                items={[
                                    { label: "Zoom In", action: "win.zoom-in" },
                                    { label: "Show Hidden", action: "win.show-hidden" },
                                ]}
                            />
                        }
                    />
                </GtkApplicationWindow>
            </GtkApplication>,
            { container: rootElement },
        );

        const window = requireWidget(windowRef);

        window.addActionEntries([
            {
                name: "zoom-in",
                activate(action, parameter) {
                    calls.push([this === action, action.getName(), parameter]);
                },
            },
            {
                name: "show-hidden",
                state: "false",
                changeState(action, value) {
                    calls.push(["show-hidden", value?.unpack()]);

                    if (value !== null) {
                        action.setState(value);
                    }
                },
            },
        ]);

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Actions" }));
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Zoom In" }));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Actions" }));
        await userEvent.click(await screen.findByText("Show Hidden"));

        expect(calls).toEqual([
            [true, "zoom-in", null],
            ["show-hidden", true],
        ]);

        expect(window.getActionState("show-hidden")?.unpack()).toBe(true);
        window.removeActionEntries([{ name: "zoom-in" }, { name: "show-hidden" }]);
        expect(window.listActions()).not.toContain("zoom-in");
        expect(window.hasAction("show-hidden")).toBe(false);
    });

    it("removes a menu item's action when it unmounts", async () => {
        const windowRef = createRef<Gtk.ApplicationWindow>();
        const appId = uniqueAppId();

        function App({ isEnabled }: { isEnabled: boolean }) {
            return (
                <GtkApplication applicationId={appId} flags={APP_FLAGS}>
                    <GtkApplicationWindow
                        ref={windowRef}
                        actions={isEnabled && <GSimpleAction name="toggle" onActivate={() => null} />}
                    />
                </GtkApplication>
            );
        }

        const { rerender } = await render(<App isEnabled={true} />, { container: rootElement });
        expect(windowRef.current?.hasAction("toggle")).toBe(true);
        await rerender(<App isEnabled={false} />);
        expect(windowRef.current?.hasAction("toggle")).toBe(false);
    });

    it("keeps a targeted action whose parameter type is recreated on each render", async () => {
        const actionRef = createRef<Gio.SimpleAction>();
        const appId = uniqueAppId();

        function App({ typeString }: { typeString: string }) {
            return (
                <GtkApplication applicationId={appId} flags={APP_FLAGS}>
                    <GtkApplicationWindow
                        actions={
                            <GSimpleAction
                                ref={actionRef}
                                name="open"
                                parameterType={GLib.VariantType.new(typeString)}
                                onActivate={() => null}
                            />
                        }
                    />
                </GtkApplication>
            );
        }

        const { rerender } = await render(<App typeString="s" />, { container: rootElement });
        const action = actionRef.current;
        await rerender(<App typeString="s" />);
        expect(actionRef.current).toBe(action);
        await expect(rerender(<App typeString="i" />)).rejects.toThrow();
    });
});

describe("render - Menu custom children", () => {
    it("writes GtkBuilder menu attributes onto items", async () => {
        const model = await renderPopoverMenu([
            { custom: "theme" },
            {
                label: "<b>Fullscreen</b>",
                action: "win.fullscreen",
                hiddenWhen: "action-disabled",
                accel: "F11",
                icon: "view-fullscreen-symbolic",
                useMarkup: true,
            },
            { displayHint: "circular-buttons", section: [{ label: "Zoom In", verbIcon: "zoom-in-symbolic" }] },
        ]);

        expect(itemString(model, 0, "custom")).toBe("theme");
        expect(itemString(model, 1, "hidden-when")).toBe("action-disabled");
        expect(itemString(model, 1, "accel")).toBe("F11");
        expect(itemString(model, 1, "icon")).toBe("view-fullscreen-symbolic");
        expect(itemString(model, 1, "use-markup")).toBe("true");
        expect(itemString(model, 2, "display-hint")).toBe("circular-buttons");
        expect(itemString(requireLink(sectionAt(model, 2)), 0, "verb-icon")).toBe("zoom-in-symbolic");
    });

    it("places a custom child in its item and keeps it across model changes", async () => {
        const menuRef = createRef<Gtk.PopoverMenu>();
        const selectorRef = createRef<Gtk.Button>();
        const { rerender } = await render(<ThemeMenu menuRef={menuRef} selectorRef={selectorRef} version={0} />);
        const menu = requireWidget(menuRef);
        const selector = requireWidget(selectorRef);
        expect(selector.isAncestor(menu)).toBe(true);
        await rerender(<ThemeMenu menuRef={menuRef} selectorRef={selectorRef} version={1} />);
        expect(requireWidget(selectorRef)).toBe(selector);
        expect(selector.isAncestor(menu)).toBe(true);
        await rerender(<ThemeMenu menuRef={menuRef} selectorRef={selectorRef} version={1} hasThemeItem={false} />);
        expect(selector.getParent()).toBeNull();
        await rerender(<ThemeMenu menuRef={menuRef} selectorRef={selectorRef} version={1} />);
        expect(selector.isAncestor(menu)).toBe(true);
    });

    it("unparents a custom child that leaves customChildren", async () => {
        const selectorRef = createRef<Gtk.Button>();

        const Menu = ({ hasSelector }: { hasSelector: boolean }) => (
            <GtkPopoverMenu
                menuModel={<GMenu items={[{ custom: "theme" }]} />}
                customChildren={hasSelector ? { theme: <GtkButton ref={selectorRef} label="Theme" /> } : {}}
            />
        );

        const { rerender } = await render(<Menu hasSelector={true} />);
        const selector = requireWidget(selectorRef);
        expect(selector.getParent()).not.toBeNull();
        await rerender(<Menu hasSelector={false} />);
        expect(selector.getParent()).toBeNull();
    });

    it("moves a custom child into the popover a menu button builds for a new model", async () => {
        const buttonRef = createRef<Gtk.MenuButton>();
        const selectorRef = createRef<Gtk.Button>();

        const Menu = ({ version }: { version: number }) => (
            <GtkMenuButton
                ref={buttonRef}
                label="Menu"
                menuModel={<GMenu key={version} items={[{ custom: "theme" }]} />}
                customChildren={{ theme: <GtkButton ref={selectorRef} label="Theme" /> }}
            />
        );

        const popover = (): Gtk.Popover => {
            const current = requireWidget(buttonRef).getPopover();

            if (current === null) {
                throw new Error("Expected the menu button to build a popover");
            }

            return current;
        };

        const { rerender } = await render(<Menu version={0} />);
        const first = popover();
        expect(requireWidget(selectorRef).isAncestor(first)).toBe(true);
        await rerender(<Menu version={1} />);
        expect(popover()).not.toBe(first);
        expect(requireWidget(selectorRef).isAncestor(popover())).toBe(true);
    });

    it("places a custom child in a menu bar submenu", async () => {
        const barRef = createRef<Gtk.PopoverMenuBar>();
        const selectorRef = createRef<Gtk.Button>();

        await render(
            <GtkPopoverMenuBar
                ref={barRef}
                menuModel={<GMenu items={[{ label: "View", submenu: [{ custom: "theme" }] }]} />}
                customChildren={{ theme: <GtkButton ref={selectorRef} label="Theme" /> }}
            />,
        );

        expect(requireWidget(selectorRef).isAncestor(requireWidget(barRef))).toBe(true);
    });

    it.each<{ place: string; toEntries: (entries: MenuItem[]) => MenuItem[] }>([
        { place: "a menu bar", toEntries: (entries) => entries },
        { place: "a section of a menu bar", toEntries: (entries) => [{ section: entries }] },
    ])("places a custom child in an entry added to $place", async ({ toEntries }) => {
        const barRef = createRef<Gtk.PopoverMenuBar>();
        const selectorRef = createRef<Gtk.Button>();
        const view: MenuItem = { label: "View", submenu: [{ custom: "theme" }] };

        const Bar = ({ hasView }: { hasView: boolean }) => (
            <GtkPopoverMenuBar
                ref={barRef}
                menuModel={<GMenu items={toEntries([{ label: "File", submenu: [] }, ...(hasView ? [view] : [])])} />}
                customChildren={{ theme: <GtkButton ref={selectorRef} label="Theme" /> }}
            />
        );

        const { rerender } = await render(<Bar hasView={false} />);
        await rerender(<Bar hasView />);
        expect(requireWidget(selectorRef).isAncestor(requireWidget(barRef))).toBe(true);
        await rerender(<Bar hasView={false} />);
        expect(requireWidget(selectorRef).getParent()).toBeNull();
        await rerender(<Bar hasView />);
        expect(requireWidget(selectorRef).isAncestor(requireWidget(barRef))).toBe(true);
    });
});

describe("render - Shortcut", () => {
    it("attaches shortcuts to the parent ShortcutController", async () => {
        const controllerRef = createRef<Gtk.ShortcutController>();

        await render(
            <GtkBox
                controllers={
                    <GtkShortcutController ref={controllerRef}>
                        <GtkShortcut
                            trigger={<GtkShortcutTrigger accelerator="<Control>s" />}
                            action={callbackAction()}
                        />
                    </GtkShortcutController>
                }
            />,
        );

        expect(controllerRef.current?.getNItems()).toBe(1);
    });

    it.each([
        {
            label: "supports an alternative trigger",
            trigger: <GtkShortcutTrigger accelerator="<Control>s|F2" />,
        },
        { label: "supports a never trigger", trigger: Gtk.NeverTrigger.get() },
    ])("$label", async ({ trigger }) => {
        const controllerRef = createRef<Gtk.ShortcutController>();

        await render(
            <GtkBox
                controllers={
                    <GtkShortcutController ref={controllerRef}>
                        <GtkShortcut trigger={trigger} action={callbackAction()} />
                    </GtkShortcutController>
                }
            />,
        );

        expect(controllerRef.current).toHaveObjectProperty("nItems", 1);
    });

    it("removes the shortcut from the controller when unmounted", async () => {
        const controllerRef = createRef<Gtk.ShortcutController>();

        const Harness = ({ hasShortcut }: { hasShortcut: boolean }) => (
            <GtkBox
                controllers={
                    <GtkShortcutController ref={controllerRef}>
                        {hasShortcut && (
                            <GtkShortcut
                                trigger={<GtkShortcutTrigger accelerator="<Control>s" />}
                                action={callbackAction()}
                            />
                        )}
                    </GtkShortcutController>
                }
            />
        );

        const { rerender } = await render(<Harness hasShortcut={true} />);
        const controller = controllerRef.current;
        expect(controller).toHaveObjectProperty("nItems", 1);
        await rerender(<Harness hasShortcut={false} />);
        expect(controllerRef.current).toBe(controller);
        expect(controller).toHaveObjectProperty("nItems", 0);
    });

    it("re-applies the trigger when it changes", async () => {
        const controllerRef = createRef<Gtk.ShortcutController>();
        const shortcutRef = createRef<Gtk.Shortcut>();

        const Harness = ({ isDisabled }: { isDisabled: boolean }) => (
            <GtkBox
                controllers={
                    <GtkShortcutController ref={controllerRef}>
                        <GtkShortcut
                            ref={shortcutRef}
                            trigger={
                                isDisabled ? Gtk.NeverTrigger.get() : <GtkShortcutTrigger accelerator="<Control>s" />
                            }
                            action={callbackAction()}
                        />
                    </GtkShortcutController>
                }
            />
        );

        const { rerender } = await render(<Harness isDisabled={false} />);
        const controller = controllerRef.current;
        const shortcut = shortcutRef.current;

        if (shortcut === null) {
            throw new Error("The shortcut was not mounted");
        }

        const trigger = shortcut.getTrigger();

        if (!(trigger instanceof Gtk.KeyvalTrigger)) {
            throw new TypeError("The shortcut did not receive a key trigger");
        }

        expect(controller).toHaveObjectProperty("nItems", 1);
        expect(trigger.getKeyval()).toBe(Gdk.KEY_s);
        expect(trigger.getModifiers()).toBe(Gdk.ModifierType.CONTROL_MASK);
        await rerender(<Harness isDisabled={true} />);
        expect(controllerRef.current).toBe(controller);
        expect(shortcutRef.current).toBe(shortcut);
        expect(controller).toHaveObjectProperty("nItems", 1);
        expect(shortcut.getTrigger()).toBe(Gtk.NeverTrigger.get());
    });
});

describe("the focus when a menu closes", () => {
    it("stays where the action of the chosen item gives it", async () => {
        const entry = createRef<Gtk.Entry>();
        const events: string[] = [];

        await render(
            <GtkBox
                actionGroups={
                    <GSimpleActionGroup
                        prefix="page"
                        actions={<GSimpleAction name="rename" onActivate={() => void entry.current?.grabFocus()} />}
                    />
                }
            >
                <GtkMenuButton
                    label="Menu"
                    menuModel={<GMenu items={[{ label: "Rename", action: "page.rename" }]} />}
                />
                <GtkEntry
                    ref={entry}
                    controllers={
                        <GtkEventControllerFocus
                            onEnter={() => events.push("enter")}
                            onLeave={() => events.push("leave")}
                        />
                    }
                />
            </GtkBox>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Rename" }));

        await waitFor(() => {
            expect(screen.queryByRole(Gtk.AccessibleRole.MENU_ITEM)).toBeNull();
        });

        await act(() => Gdk.Display.getDefault()?.sync());
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(entry.current).toHaveFocus();
        expect(events).toEqual(["enter"]);
    });
});
