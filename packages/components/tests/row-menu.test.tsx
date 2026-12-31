import type { ColumnViewColumn, ListItem, RowMenuProps } from "@gtkx/components";
import type { ReactNode } from "react";
import { ColumnView, GridView, ListView } from "@gtkx/components";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu, GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkBox, GtkButton, GtkEntry, GtkGestureClick, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { frames } from "./helpers/frames.js";
import { ScrollWrapper } from "./helpers/scroll-wrapper.js";

type ViewProps = RowMenuProps & {
    items: ListItem<string>[];
    controllers?: ReactNode;
    shouldStickToEnd?: boolean;
    textDirection?: Gtk.TextDirection;
    onViewableItemsChanged?: (ids: string[]) => void;
};

type View = (props: ViewProps) => ReactNode;
type TableProps = Partial<ViewProps> & { View: View; onRename?: (id: string | null) => void };

const views: [string, View][] = [
    ["ListView", (props) => <ListView accessibleLabel="Rows" renderItem={renderRow} {...props} />],
    ["GridView", (props) => <GridView accessibleLabel="Rows" renderItem={renderRow} maxColumns={1} {...props} />],
    ["ColumnView", (props) => <ColumnView accessibleLabel="Rows" columns={columns} {...props} />],
];

const rows = (count: number): ListItem<string>[] =>
    Array.from({ length: count }, (_, index) => ({ id: String(index), value: `row ${String(index)}` }));

const renderRow = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} heightRequest={30} />;

const columns: ColumnViewColumn<string>[] = [
    { id: "name", title: "Name", expand: true, renderCell: renderRow },
    { id: "size", title: "Size", renderCell: () => null },
];

const Table = ({ View, items = rows(5), onSetupRowMenu, onRename, ...props }: TableProps): ReactNode => {
    const [target, setTarget] = useState<string | null>(null);

    return (
        <ScrollWrapper
            actionGroups={
                <GSimpleActionGroup
                    prefix="row"
                    actions={<GSimpleAction name="rename" onActivate={() => onRename?.(target)} />}
                />
            }
        >
            <View
                items={items}
                rowMenu={<GMenu items={[{ label: `Rename ${target ?? "nothing"}`, action: "row.rename" }]} />}
                onSetupRowMenu={(id) => {
                    setTarget(id);
                    onSetupRowMenu?.(id);
                }}
                {...props}
            />
        </ScrollWrapper>
    );
};

const getView = (): Gtk.Widget => screen.getByLabelText("Rows");

const findRow = async (text: string): Promise<Gtk.Widget> => {
    let row: Gtk.Widget = await screen.findByText(text);

    for (let parent = row.getParent(); parent !== null && !(parent instanceof Gtk.ListBase);) {
        row = parent;
        parent = row.getParent();
    }

    return row;
};

const getMenu = (): Gtk.PopoverMenu | null => {
    for (let child = getView().getLastChild(); child !== null; child = child.getPrevSibling()) {
        if (child instanceof Gtk.PopoverMenu) {
            return child;
        }
    }

    return null;
};

const getScroll = (): number => getView().getAncestor(Gtk.ScrolledWindow)?.getVadjustment().getValue() ?? 0;

const scroll = async (value: number): Promise<void> => {
    await act(() => getView().getAncestor(Gtk.ScrolledWindow)?.getVadjustment().setValue(value));
    await frames(getView(), 3);
};

const getFocus = (): Gtk.Widget | null => getView().getRoot()?.getFocus() ?? null;

const getPointedArea = (): { top: number; bottom: number } => {
    const [, area] = getMenu()?.getPointingTo() ?? [];

    return { top: area?.y ?? 0, bottom: (area?.y ?? 0) + (area?.height ?? 0) };
};

const getArea = (row: Gtk.Widget): { top: number; bottom: number } => {
    const [, bounds] = row.computeBounds(getView());

    return { top: bounds.getY(), bottom: bounds.getY() + bounds.getHeight() };
};

describe.each(views)("the row menu of a %s", (_name, View) => {
    it("opens for the row that a right-click hits, its padding included, and runs the chosen action", async () => {
        const onSetupRowMenu = vi.fn();
        const onRename = vi.fn();
        await render(<Table View={View} onSetupRowMenu={onSetupRowMenu} onRename={onRename} />);
        await userEvent.pointer(await findRow("row 2"), "[MouseRight]", { x: 20, y: 1 });
        expect(await screen.findByText("Rename 2")).toBeVisible();
        expect(onSetupRowMenu.mock.calls).toEqual([["2"]]);
        await userEvent.click(screen.getByText("Rename 2"));
        await waitFor(() => expect(onRename.mock.calls).toEqual([["2"]]));
        expect(getMenu()?.getVisible()).toBe(false);
    });

    it("opens for the row that a long press hits", async () => {
        await render(<Table View={View} />);
        const row = await findRow("row 3");
        await frames(getView(), 3);
        const [, bounds] = row.computeBounds(getView());

        const press = [...getView().observeControllers()].find(
            (controller) => controller instanceof Gtk.GestureLongPress,
        );

        await act(() => {
            press?.emit("pressed", bounds.getWidth() / 2, bounds.getY() + 1);
        });

        expect(await screen.findByText("Rename 3")).toBeVisible();
    });

    it.each(["{Shift>}{F10}{/Shift}", "{Menu}"])("opens under the focused row with %s", async (keys) => {
        await render(<Table View={View} />);
        const row = await findRow("row 2");
        getView().grabFocus();
        await userEvent.keyboard(getView(), "{ArrowDown}{ArrowDown}");
        const focus = getFocus();
        expect(focus?.isAncestor(row) === true || focus === row).toBe(true);
        await userEvent.keyboard(getView(), keys);
        expect(await screen.findByText("Rename 2")).toBeVisible();
        expect(getPointedArea()).toEqual(getArea(row));
        await userEvent.keyboard(screen.getByText("Rename 2"), "{Escape}");
        await waitFor(() => expect(getMenu()?.getVisible()).toBe(false));
        await frames(getView(), 3);
        expect(getFocus()).toBe(focus);
    });

    it.runIf(future.v3RealKeyEvents)("scrolls back to the focused row before it opens there", async () => {
        await render(<Table View={View} items={rows(200)} />);
        await findRow("row 1");
        getView().grabFocus();
        await userEvent.keyboard(getView(), "{ArrowDown}");
        await scroll(3000);
        await userEvent.keyboard(getView(), "{Menu}");
        expect(await screen.findByText("Rename 1")).toBeVisible();
        expect(getPointedArea()).toEqual(getArea(await findRow("row 1")));
        expect(getScroll()).toBeLessThan(100);
    });

    it("leaves a right-click past the last row to the app", async () => {
        const onSetupRowMenu = vi.fn();
        const onPressed = vi.fn<() => void>();

        await render(
            <Table
                View={View}
                items={rows(1)}
                onSetupRowMenu={onSetupRowMenu}
                controllers={<GtkGestureClick button={Gdk.BUTTON_SECONDARY} onPressed={() => onPressed()} />}
            />,
        );

        await findRow("row 0");
        await userEvent.pointer(getView(), "[MouseRight]", { x: 5, y: getView().getHeight() - 5 });
        expect(onPressed).toHaveBeenCalledTimes(1);
        expect(onSetupRowMenu).not.toHaveBeenCalled();
        expect(getMenu()?.getVisible()).toBe(false);
    });

    it("stays where it is while it follows the end of its items", async () => {
        const onViewableItemsChanged = vi.fn<(ids: string[]) => void>();

        await render(
            <Table View={View} items={rows(200)} shouldStickToEnd onViewableItemsChanged={onViewableItemsChanged} />,
        );

        await findRow("row 199");
        await scroll(3000);
        const id = String(onViewableItemsChanged.mock.lastCall?.[0][2]);
        const reported = onViewableItemsChanged.mock.calls.length;
        await userEvent.pointer(await findRow(`row ${id}`), "[MouseRight]");
        expect(await screen.findByText(`Rename ${id}`)).toBeVisible();
        await frames(getView(), 5);
        expect(getScroll()).toBe(3000);
        expect(onViewableItemsChanged.mock.calls).toHaveLength(reported);
    });

    it("has no popover without a menu", async () => {
        await render(<Table View={View} rowMenu={null} />);
        await userEvent.pointer(await findRow("row 1"), "[MouseRight]");
        expect(getMenu()).toBeNull();
    });
});

describe.each(views)("the direction of the row menu of a %s", (_name, View) => {
    const { LTR, RTL } = Gtk.TextDirection;

    const getSide = (row: Gtk.Widget): string => {
        const popup = getMenu()?.getSurface() as Gdk.Surface & Gdk.Popup;
        const [, bounds] = row.computeBounds(getView().getRoot() as Gtk.Window);
        const pointer = bounds.getX() + bounds.getWidth() / 2;

        return popup.getPositionX() + popup.getWidth() / 2 > pointer ? "right" : "left";
    };

    afterEach(() => {
        Gtk.Widget.setDefaultDirection(LTR);
    });

    it.each([
        ["right", "a left-to-right language", LTR, undefined],
        ["left", "a right-to-left language", RTL, undefined],
        ["left", "a right-to-left view", LTR, RTL],
        ["right", "a left-to-right view", RTL, LTR],
    ])("opens to the %s of the pointer in %s", async (side, _case, defaultDirection, textDirection) => {
        Gtk.Widget.setDefaultDirection(defaultDirection);

        await render(
            <ScrollWrapper minContentWidth={600}>
                <View
                    items={rows(1)}
                    rowMenu={<GMenu items={[{ label: "Rename", action: "row.rename" }]} />}
                    {...(textDirection === undefined ? {} : { textDirection })}
                />
            </ScrollWrapper>,
        );

        const row = await findRow("row 0");
        await userEvent.pointer(row, "[MouseRight]");
        expect(await screen.findByText("Rename")).toBeVisible();
        await frames(getView(), 5);
        expect(getSide(row)).toBe(side);
    });
});

describe.each(views)("a widget in the row menu of a %s", (_name, View) => {
    const Rated = ({ onRate }: { onRate?: (id: string | null) => void }): ReactNode => {
        const [target, setTarget] = useState<string | null>(null);

        return (
            <ScrollWrapper>
                <View
                    items={rows(5)}
                    rowMenu={<GMenu items={[{ custom: "rating" }, { label: "Rename", action: "row.rename" }]} />}
                    rowMenuCustomChildren={{
                        rating: (
                            <GtkBox>
                                <GtkLabel label={`Rating of ${target ?? "nothing"}`} />
                                <GtkButton label="Five Stars" onClicked={() => onRate?.(target)} />
                                <GtkEntry accessibleLabel="Note" />
                            </GtkBox>
                        ),
                    }}
                    onSetupRowMenu={setTarget}
                />
            </ScrollWrapper>
        );
    };

    it("works for the row that a right-click hits", async () => {
        const onRate = vi.fn();
        await render(<Rated onRate={onRate} />);
        await userEvent.pointer(await findRow("row 2"), "[MouseRight]");
        expect(await screen.findByText("Rating of 2")).toBeVisible();
        await userEvent.click(screen.getByText("Five Stars"));
        expect(onRate.mock.calls).toEqual([["2"]]);
    });

    it("takes the keyboard focus after Shift+F10", async () => {
        await render(<Rated />);
        await findRow("row 1");
        getView().grabFocus();
        await userEvent.keyboard(getView(), "{ArrowDown}");
        await userEvent.keyboard(getView(), "{Shift>}{F10}{/Shift}");
        expect(await screen.findByText("Rating of 1")).toBeVisible();
        const note = screen.getByLabelText("Note");
        await userEvent.type(note, "live");
        expect(note).toHaveObjectProperty("text", "live");
        expect(getMenu()?.getVisible()).toBe(true);
    });
});

describe("the row menu of a tree", () => {
    const tree: ListItem<string>[] = [
        { id: "music", value: "Music", children: [{ id: "album", value: "Album" }] },
        { id: "videos", value: "Videos" },
    ];

    it("opens for the nested row", async () => {
        const onSetupRowMenu = vi.fn();

        await render(
            <Table
                items={tree}
                View={(props) => (
                    <ColumnView accessibleLabel="Rows" expandedIds={["music"]} columns={columns} {...props} />
                )}
                onSetupRowMenu={onSetupRowMenu}
            />,
        );

        await userEvent.pointer(await findRow("Album"), "[MouseRight]");
        await userEvent.keyboard(await screen.findByText("Rename album"), "{Escape}");
        await userEvent.pointer(await findRow("Videos"), "[MouseRight]");
        expect(onSetupRowMenu.mock.calls).toEqual([["album"], ["videos"]]);
    });
});

describe("the row menu of a view with section headers", () => {
    it("leaves the headers alone", async () => {
        const onSetupRowMenu = vi.fn();

        await render(
            <ScrollWrapper>
                <ListView
                    sections={[{ id: "today", value: "Today", data: rows(2) }]}
                    renderItem={renderRow}
                    renderHeader={({ section }) => <GtkLabel label={section} />}
                    rowMenu={<GMenu items={[{ label: "Rename", action: "row.rename" }]} />}
                    onSetupRowMenu={onSetupRowMenu}
                />
            </ScrollWrapper>,
        );

        await userEvent.pointer(await screen.findByText("Today"), "[MouseRight]");
        expect(onSetupRowMenu).not.toHaveBeenCalled();
        await userEvent.pointer(await findRow("row 1"), "[MouseRight]");
        expect(onSetupRowMenu.mock.calls).toEqual([["1"]]);
    });
});
