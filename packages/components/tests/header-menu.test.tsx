import type { ColumnViewColumn } from "@gtkx/components";
import type { ReactNode } from "react";
import { ColumnView } from "@gtkx/components";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu } from "@gtkx/jsx/gio";
import { GtkEntry, GtkLabel, GtkSwitch } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { clickWithPointer } from "./helpers/real-click.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type HeaderMenu = ColumnViewColumn<string>["headerMenu"];

const { COLUMN_HEADER } = Gtk.AccessibleRole;
const items = ["Oslo", "Rome", "Turin"].map((value) => ({ id: value, value }));

const Table = ({ columns }: { columns: ColumnViewColumn<string>[] }): ReactNode => (
    <ScrollWrapper minContentWidth={500}>
        <ColumnView accessibleLabel="Cities" items={items} columns={columns} />
    </ScrollWrapper>
);

const column = (title: string, extra?: Partial<ColumnViewColumn<string>>): ColumnViewColumn<string> => ({
    id: title.toLowerCase(),
    title,
    renderCell: ({ item }) => <GtkLabel label={item} />,
    ...extra,
});

const withMenu = (headerMenu: HeaderMenu): ColumnViewColumn<string> => column("City", { headerMenu });

const filterColumn = (title: string, filter: ReactNode): ColumnViewColumn<string> =>
    column(title, {
        headerMenu: <GMenu items={[{ label: `Sort by ${title}` }, { custom: "filter" }]} />,
        headerMenuCustomChildren: { filter },
    });

const getHeader = (name: string): Gtk.Widget => screen.getByRole(COLUMN_HEADER, { name });

const getShownMenus = (): Gtk.Widget[] =>
    screen.queryAllByRole(Gtk.AccessibleRole.MENU).filter((menu) => menu.getMapped());

function createHideModel(): Gio.Menu {
    const menu = Gio.Menu.new();
    menu.append("Hide", null);

    return menu;
}

describe("the header menu of a column", () => {
    const HideMenu = (): ReactNode => <GMenu items={[{ label: "Hide" }]} />;

    it.each<[string, HeaderMenu]>([
        ["a menu element", <GMenu key="menu" items={[{ label: "Hide" }]} />],
        ["a component that renders a menu", <HideMenu key="component" />],
        ["an array with a menu", [false, <HideMenu key="component" />]],
        ["an existing menu model", createHideModel()],
    ])("opens from %s", async (_case, headerMenu) => {
        await render(<Table columns={[withMenu(headerMenu)]} />);
        await userEvent.pointer(getHeader("City"), "[MouseRight]");
        expect(await screen.findByText("Hide")).toBeVisible();
    });

    it("follows a condition", async () => {
        const draw = (canHide: boolean): ReactNode => <Table columns={[withMenu(canHide && <HideMenu />)]} />;
        const { rerender } = await render(draw(false));
        await userEvent.pointer(getHeader("City"), "[MouseRight]");
        expect(getShownMenus()).toEqual([]);
        await rerender(draw(true));
        await userEvent.pointer(getHeader("City"), "[MouseRight]");
        expect(await screen.findByText("Hide")).toBeVisible();
    });
});

describe("a widget in the header menu of a column", () => {
    const Filter = ({ name }: { name: string }): ReactNode => {
        const [isOn, setIsOn] = useState(false);

        return <GtkSwitch accessibleLabel={`Filter ${name}`} active={isOn} onNotifyActive={setIsOn} />;
    };

    it("shows in the menu that a right-click opens at the pointer", async () => {
        await render(<Table columns={[column("Land"), filterColumn("City", <Filter name="City" />)]} />);
        const header = getHeader("City");
        await userEvent.pointer(header, "[MouseRight]", { x: 12, y: 7 });
        expect(await screen.findByLabelText("Filter City")).toBeVisible();
        expect(screen.getByText("Sort by City")).toBeVisible();
        const menu = screen.getByLabelText("Filter City").getAncestor(Gtk.PopoverMenu);
        const view = screen.getByLabelText("Cities");
        const [, point] = header.computePoint(view, new Graphene.Point({ x: 12, y: 7 }));
        const [, area] = menu instanceof Gtk.PopoverMenu ? menu.getPointingTo() : [];
        expect(area).toMatchObject({ x: Math.round(point.x), y: Math.round(point.y) });
    });

    it("keeps its state from one opening to the next", async () => {
        await render(<Table columns={[filterColumn("City", <Filter name="City" />)]} />);
        await userEvent.pointer(getHeader("City"), "[MouseRight]");
        const filter = await screen.findByLabelText("Filter City");
        await userEvent.click(filter);
        await userEvent.keyboard(filter, "{Escape}");
        await waitFor(() => expect(getShownMenus()).toEqual([]));
        await userEvent.pointer(getHeader("City"), "[MouseRight]");
        expect(await screen.findByLabelText("Filter City")).toBeChecked();
    });

    it("takes the keyboard focus and typed text", async () => {
        await render(<Table columns={[filterColumn("City", <GtkEntry accessibleLabel="Search City" />)]} />);
        await clickWithPointer(getHeader("City"), Gdk.BUTTON_SECONDARY);
        const search = await screen.findByLabelText("Search City");
        await clickWithPointer(search);
        expect(search).toHaveFocus();
        await userEvent.type(search, "ro");
        expect(search).toHaveObjectProperty("text", "ro");
    });

    it("belongs to one column, also after the columns change places", async () => {
        const city = filterColumn("City", <Filter name="City" />);
        const land = filterColumn("Land", <Filter name="Land" />);
        const { rerender } = await render(<Table columns={[city, land]} />);
        await userEvent.pointer(getHeader("Land"), "[MouseRight]");
        expect(await screen.findByLabelText("Filter Land")).toBeVisible();
        expect(getShownMenus()).toHaveLength(1);
        await userEvent.keyboard(screen.getByLabelText("Filter Land"), "{Escape}");
        await rerender(<Table columns={[land, city]} />);
        await userEvent.pointer(getHeader("City"), "[MouseRight]");
        expect(await screen.findByLabelText("Filter City")).toBeVisible();
        expect(getShownMenus()).toHaveLength(1);
    });

    it("leaves the menu closed while the column has none", async () => {
        const columns = [column("City", { headerMenuCustomChildren: { filter: <Filter name="City" /> } })];
        await render(<Table columns={columns} />);
        await userEvent.pointer(getHeader("City"), "[MouseRight]");
        expect(getShownMenus()).toEqual([]);
    });
});
