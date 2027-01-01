import type { ReactNode } from "react";
import { ColumnView, type ColumnViewColumn, type ColumnViewProps } from "@gtkx/components";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu, GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkBox, GtkButton, GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { clickWithPointer } from "./helpers/real-click.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type Table = Partial<Omit<ColumnViewProps<string>, "sections" | "renderHeader">>;

const { ASCENDING, DESCENDING } = Gtk.SortType;
const { COLUMN_HEADER } = Gtk.AccessibleRole;
const items = ["Oslo", "Rome", "Turin"].map((value) => ({ id: value, value }));

const column = (title: string, extra?: Partial<ColumnViewColumn<string>>): ColumnViewColumn<string> => ({
    id: title.toLowerCase(),
    title,
    renderCell: ({ item }) => <GtkLabel label={`${title} of ${item}`} />,
    ...extra,
});

const columns = [
    column("City", { isSortable: true }),
    column("Note"),
    column("Land", { headerMenu: <GMenu items={[{ label: "Hide" }]} /> }),
    column("Size", { isSortable: true }),
];

const draw = (table?: Table): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <GtkButton label="Before" />
        <ScrollWrapper minContentWidth={500}>
            <ColumnView accessibleLabel="Cities" items={items} columns={columns} {...table} />
        </ScrollWrapper>
        <GtkButton label="After" />
    </GtkBox>
);

const getButton = (name: string): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.BUTTON, { name });
const getHeader = (name: string): Gtk.Widget => screen.getByRole(COLUMN_HEADER, { name });
const getFocus = (): Gtk.Widget | null => screen.getByLabelText("Cities").getRoot()?.getFocus() ?? null;

const getCell = (title: string, city: string): Gtk.Widget => {
    const cell = screen.getByText(`${title} of ${city}`).getParent();

    if (cell === null) {
        throw new Error(`No cell shows ${title} of ${city}`);
    }

    return cell;
};

const getRow = (city: string): Gtk.Widget | null => getCell("City", city).getParent();

const press = async (keys: string): Promise<void> => {
    const focus = getFocus();

    if (focus === null) {
        throw new Error("Nothing has the keyboard focus");
    }

    await userEvent.keyboard(focus, keys);
};

const focusWidget = async (widget: Gtk.Widget): Promise<void> => {
    await act(() => {
        widget.grabFocus();
    });
};

const getShownMenus = (): Gtk.Widget[] =>
    screen.queryAllByRole(Gtk.AccessibleRole.MENU).filter((menu) => menu.getMapped());

describe.runIf(future.v3FocusableColumnHeaders)("column headers with future.v3FocusableColumnHeaders", () => {
    it("take the focus from Tab before the rows, and skip a header without a use", async () => {
        await render(draw());
        await focusWidget(getButton("Before"));
        await press("{Tab}");
        expect(getHeader("City")).toHaveFocus();
        await press("{Tab}");
        expect(getHeader("Land")).toHaveFocus();
        await press("{Tab}{Tab}");
        expect(getRow("Oslo")).toHaveFocus();
        await press("{Shift>}{Tab}{/Shift}");
        expect(getHeader("Size")).toHaveFocus();
    });

    it("are one stop for Tab with the tab behavior of a single cell", async () => {
        await render(draw({ tabBehavior: Gtk.ListTabBehavior.CELL }));
        await focusWidget(getButton("Before"));
        await press("{Tab}{Tab}");
        expect(getRow("Oslo")).toHaveFocus();
    });

    it("pass the focus to each other with Left and Right, and to and from the rows with Down and Up", async () => {
        await render(draw());
        await focusWidget(screen.getByLabelText("Cities"));
        expect(getRow("Oslo")).toHaveFocus();
        await press("{ArrowUp}");
        expect(getHeader("City")).toHaveFocus();
        await press("{ArrowRight}{ArrowRight}");
        expect(getHeader("Size")).toHaveFocus();
        await press("{ArrowLeft}");
        expect(getHeader("Land")).toHaveFocus();
        await press("{ArrowDown}");
        expect(getRow("Oslo")).toHaveFocus();
        await press("{ArrowDown}{ArrowUp}");
        expect(getRow("Oslo")).toHaveFocus();
    });

    it("return to the row and the column that the focus came from", async () => {
        await render(draw({ columns: columns.map((entry) => ({ ...entry, isFocusable: true })) }));
        await focusWidget(screen.getByLabelText("Cities"));
        await press("{ArrowRight}{ArrowRight}{ArrowRight}");
        expect(getCell("Land", "Oslo")).toHaveFocus();
        await press("{ArrowUp}");
        expect(getHeader("Land")).toHaveFocus();
        await press("{ArrowRight}{ArrowDown}");
        expect(getCell("Size", "Oslo")).toHaveFocus();
    });

    it("sort with Enter and Space, turning the order around on the second press", async () => {
        const onSortChanged = vi.fn();
        await render(draw({ onSortChanged }));
        await focusWidget(getButton("Before"));
        await press("{Tab}{Enter}");
        expect(onSortChanged.mock.calls).toEqual([["city", ASCENDING]]);
        await press(" ");
        expect(onSortChanged.mock.calls.slice(1)).toEqual([["city", DESCENDING]]);
        await press("{Tab}{Tab}{Enter}");
        expect(onSortChanged.mock.calls.slice(2)).toEqual([["size", ASCENDING]]);
        expect(getHeader("Size")).toHaveFocus();
    });

    it("leave Enter to the rows once those have the focus", async () => {
        const onActivate = vi.fn();
        const onSortChanged = vi.fn();
        await render(draw({ onActivate, onSortChanged }));
        await focusWidget(getButton("Before"));
        await press("{Tab}{ArrowDown}{Enter}");
        expect(onActivate).toHaveBeenCalledOnce();
        expect(onSortChanged).not.toHaveBeenCalled();
    });

    it.each(["{ContextMenu}", "{Shift>}{F10}{/Shift}"])(
        "open their menu with %s and take the focus back",
        async (keys) => {
            await render(draw());
            await focusWidget(getButton("Before"));
            await press(`{Tab}${keys}`);
            expect(getShownMenus()).toEqual([]);
            await press(`{Tab}${keys}`);
            await waitFor(() => expect(getShownMenus()).toHaveLength(1));
            expect(await screen.findByText("Hide")).toBeVisible();
            await press("{Escape}");
            await waitFor(() => expect(getShownMenus()).toEqual([]));
            expect(getHeader("Land")).toHaveFocus();
        },
    );

    it.each([
        ["hides", (entry: ColumnViewColumn<string>) => [{ ...entry, visible: false }]],
        ["removes", () => []],
    ])("pass the focus on when the menu %s its own column", async (_name, hide) => {
        const Hiding = (): ReactNode => {
            const [isHidden, setIsHidden] = useState(false);
            const headerMenu = <GMenu items={[{ label: "Hide", action: "table.hide" }]} />;
            const land = column("Land", { headerMenu });
            const shown = columns.flatMap((entry) => (entry.id === "land" ? (isHidden ? hide(land) : land) : entry));

            return (
                <GtkBox
                    actionGroups={
                        <GSimpleActionGroup
                            prefix="table"
                            actions={<GSimpleAction name="hide" onActivate={() => setIsHidden(true)} />}
                        />
                    }
                >
                    {draw({ columns: shown })}
                </GtkBox>
            );
        };

        await render(<Hiding />);
        await focusWidget(getButton("Before"));
        await press("{Tab}{Tab}{ContextMenu}");
        await screen.findByText("Hide");
        await press("{Enter}");
        await waitFor(() => expect(screen.queryByRole(COLUMN_HEADER, { name: "Land" })).toBeNull());
        await waitFor(() => expect(getFocus()).toBeVisible());
        await press("{ArrowDown}");
        await waitFor(() => expect(getRow("Oslo")).toHaveFocus());
    });

    it("let the keys work in a menu that a right-click opened", async () => {
        await render(draw());
        await clickWithPointer(getHeader("Land"), Gdk.BUTTON_SECONDARY);
        const item = await screen.findByText("Hide");
        await waitFor(() => expect(getFocus()?.getAncestor(Gtk.PopoverMenu)).not.toBeNull());
        await press("{ArrowDown}");
        expect(getFocus()).toContainElement(item);
    });

    it("leave the focus on its row when the user drags the edge of a header", async () => {
        const resizable = columns.map((entry) => ({ ...entry, resizable: true }));
        await render(draw({ columns: resizable }));
        await focusWidget(screen.getByLabelText("Cities"));
        await press("{ArrowDown}");
        const header = getHeader("City");
        const width = header.getWidth();
        await userEvent.drag(header, 60, 0, { startX: width + 5, startY: 5 });
        expect(header.getWidth()).toBeGreaterThan(width);
        expect(getRow("Rome")).toHaveFocus();
    });

    it("skip a hidden column", async () => {
        const hidden = columns.map((entry) => ({ ...entry, visible: entry.id !== "city" }));
        await render(draw({ columns: hidden }));
        await focusWidget(getButton("Before"));
        await press("{Tab}");
        expect(getHeader("Land")).toHaveFocus();
    });

    it("follow Left and Right in a right-to-left language", async () => {
        Gtk.Widget.setDefaultDirection(Gtk.TextDirection.RTL);

        onTestFinished(() => {
            Gtk.Widget.setDefaultDirection(Gtk.TextDirection.LTR);
        });

        await render(draw());
        await focusWidget(getButton("Before"));
        await press("{Tab}{ArrowLeft}");
        expect(getHeader("Land")).toHaveFocus();
        await press("{ArrowRight}");
        expect(getHeader("City")).toHaveFocus();
    });

    it("leave Tab to the widget after a view without rows", async () => {
        await render(draw({ items: [] }));
        await focusWidget(getButton("Before"));
        await press("{Tab}{Tab}{Tab}{Tab}");
        expect(getButton("After")).toHaveFocus();
    });

    it("leave Up to an entry in the first row", async () => {
        const renderCell = ({ item }: { item: string }): ReactNode => <GtkEntry accessibleLabel={item} />;
        await render(draw({ columns: [column("City", { isSortable: true, renderCell })] }));
        await focusWidget(screen.getByLabelText("Oslo"));
        const focus = getFocus();
        await press("{ArrowUp}");
        expect(getHeader("City")).not.toHaveFocus();
        expect(getFocus()).toBe(focus);
    });
});

describe.runIf(future.v3FocusableColumnHeaders)("column headers of a view with hasUnfocusableHeaders", () => {
    it("leave the focus to the rows", async () => {
        const onActivate = vi.fn();
        const onSortChanged = vi.fn();
        await render(draw({ hasUnfocusableHeaders: true, onActivate, onSortChanged }));
        await focusWidget(getButton("Before"));
        await press("{Tab}");
        expect(getRow("Oslo")).toHaveFocus();
        await press("{ArrowUp}");
        expect(getRow("Oslo")).toHaveFocus();
        await press("{Enter}");
        expect(onActivate).toHaveBeenCalledOnce();
        expect(onSortChanged).not.toHaveBeenCalled();
        await press("{Shift>}{Tab}{/Shift}");
        expect(getButton("Before")).toHaveFocus();
    });

    it("sort and open their menu with the pointer", async () => {
        const onSortChanged = vi.fn();
        await render(draw({ hasUnfocusableHeaders: true, onSortChanged }));
        await focusWidget(screen.getByLabelText("Cities"));
        await press("{ArrowDown}");
        await clickWithPointer(getHeader("City"));
        expect(onSortChanged.mock.calls).toEqual([["city", ASCENDING]]);
        expect(getRow("Rome")).toHaveFocus();
        await clickWithPointer(getHeader("Land"), Gdk.BUTTON_SECONDARY);
        expect(await screen.findByText("Hide")).toBeVisible();
        await press("{Escape}");
        await waitFor(() => expect(getShownMenus()).toEqual([]));
        await waitFor(() => expect(getRow("Rome")).toHaveFocus());
    });

    it("leave the headers of another view in the window focusable", async () => {
        const towns = [column("Town", { isSortable: true })];

        await render(
            <GtkBox>
                {draw({ hasUnfocusableHeaders: true })}
                <ScrollWrapper minContentWidth={500}>
                    <ColumnView accessibleLabel="Towns" items={items} columns={towns} />
                </ScrollWrapper>
            </GtkBox>,
        );

        await focusWidget(screen.getByLabelText("Towns"));
        await press("{ArrowUp}");
        expect(getHeader("Town")).toHaveFocus();
        await focusWidget(screen.getByLabelText("Cities"));
        await press("{ArrowUp}");
        expect(getRow("Oslo")).toHaveFocus();
    });

    it("pass the focus to the rows once the prop is set, and take it again without the prop", async () => {
        const { rerender } = await render(draw());
        await focusWidget(getButton("Before"));
        await press("{Tab}");
        expect(getHeader("City")).toHaveFocus();
        await rerender(draw({ hasUnfocusableHeaders: true }));
        expect(getRow("Oslo")).toHaveFocus();
        await press("{Shift>}{Tab}{/Shift}");
        expect(getButton("Before")).toHaveFocus();
        await rerender(draw());
        await press("{Tab}");
        expect(getHeader("City")).toHaveFocus();
    });

    it("leave the focus to the rows when their own menu sets the prop", async () => {
        const Opting = (): ReactNode => {
            const [isOptedOut, setIsOptedOut] = useState(false);
            const headerMenu = <GMenu items={[{ label: "Skip headers", action: "table.skip" }]} />;

            return (
                <GtkBox
                    actionGroups={
                        <GSimpleActionGroup
                            prefix="table"
                            actions={<GSimpleAction name="skip" onActivate={() => setIsOptedOut(true)} />}
                        />
                    }
                >
                    {draw({ columns: [column("City", { headerMenu })], hasUnfocusableHeaders: isOptedOut })}
                </GtkBox>
            );
        };

        await render(<Opting />);
        await focusWidget(getButton("Before"));
        await press("{Tab}{ContextMenu}");
        await screen.findByText("Skip headers");
        await press("{Enter}");
        await waitFor(() => expect(getShownMenus()).toEqual([]));
        await waitFor(() => expect(getRow("Oslo")).toHaveFocus());
    });
});

describe.skipIf(future.v3FocusableColumnHeaders)("column headers without future.v3FocusableColumnHeaders", () => {
    it("never take the focus", async () => {
        await render(draw());
        await focusWidget(getButton("Before"));
        await userEvent.tab(getButton("Before"));
        expect(getRow("Oslo")).toHaveFocus();
    });
});
