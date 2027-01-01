import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkCustomFilter,
    GtkFilterListModel,
    GtkGridView,
    GtkListView,
    type GtkListViewProps,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkSignalListItemFactory,
    GtkStringList,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { useAfterLayout } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactElement, type ReactNode, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { frames } from "../helpers/frames.js";
import { ItemFactory } from "../helpers/list-view-render.js";

type ScrollableView = Gtk.ColumnView | Gtk.GridView | Gtk.ListView;
type View = (props: { viewRef: (view: ScrollableView | null) => void }) => ReactNode;

const ROW = 200;
const rows = Array.from({ length: 400 }, (_, index) => `Row ${String(index)}`);
const model = <GtkNoSelection model={<GtkStringList strings={rows} />} />;

const factory = (
    <GtkSignalListItemFactory
        onSetup={(item) => {
            if (item instanceof Gtk.ListItem) {
                item.setChild(new Gtk.Label());
            }
        }}
        onBind={(item) => {
            const child = item instanceof Gtk.ListItem ? item.getChild() : null;
            const row = item instanceof Gtk.ListItem ? item.getItem() : null;

            if (child instanceof Gtk.Label && row instanceof Gtk.StringObject) {
                child.setLabel(row.getString());
            }
        }}
    />
);

const views: [string, View][] = [
    ["GtkListView", ({ viewRef }) => <GtkListView ref={viewRef} model={model} factory={factory} />],
    ["GtkGridView", ({ viewRef }) => <GtkGridView ref={viewRef} model={model} factory={factory} maxColumns={1} />],
    [
        "GtkColumnView",
        ({ viewRef }) => (
            <GtkColumnView ref={viewRef} model={model}>
                <GtkColumnViewColumn title="Row" factory={factory} />
            </GtkColumnView>
        ),
    ],
];

const VIEW_HEIGHT = 300;
const TALL_ROW = 10;

const scrollToRow = (view: ScrollableView): void => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(ROW, null, Gtk.ListScrollFlags.NONE, null);
    } else {
        view.scrollTo(ROW, Gtk.ListScrollFlags.NONE, null);
    }
};

const inLayoutPass = (view: ScrollableView, pass: number, action: () => void): void => {
    if (pass === 0) {
        action();
    } else {
        view.getNative()
            ?.getSurface()
            ?.once("layout", () => {
                inLayoutPass(view, pass - 1, action);
            })
            .requestLayout();
    }
};

const OpenedAtRow = ({ View, pass }: { View: View; pass: number }): ReactNode => {
    const [view, setView] = useState<ScrollableView | null>(null);

    useAfterLayout(view, (shown) => {
        inLayoutPass(shown, pass - 1, () => {
            scrollToRow(shown);
        });
    });

    return (
        <GtkWindow defaultWidth={300} defaultHeight={300}>
            <GtkScrolledWindow name="rows">
                <View viewRef={setView} />
            </GtkScrolledWindow>
        </GtkWindow>
    );
};

const sizedRows = (getHeight: (position: number) => number, onBind?: () => void): ReactElement => (
    <GtkSignalListItemFactory
        onBind={(item) => {
            const row = item instanceof Gtk.ListItem ? item.getItem() : null;

            if (item instanceof Gtk.ListItem && row instanceof Gtk.StringObject) {
                const heightRequest = getHeight(item.getPosition());
                item.setChild(new Gtk.Label({ label: row.getString(), heightRequest }));
                onBind?.();
            }
        }}
    />
);

const evenRows = (onBind?: () => void): ReactElement => sizedRows(() => 40, onBind);

const renderTallRow = (item: unknown): ReactNode =>
    item instanceof Gtk.StringObject && item.getString() === "Row 4" ? (
        <GtkBox heightRequest={1500}>
            <GtkButton label="Copy" valign={Gtk.Align.START} />
        </GtkBox>
    ) : (
        <GtkBox heightRequest={60} />
    );

const rowsWithTallOne = (): ReactElement => sizedRows((position) => (position === TALL_ROW ? 2000 : 40));

const List = ({ height = VIEW_HEIGHT, ...props }: GtkListViewProps & { height?: number }): ReactNode => (
    <GtkScrolledWindow name="rows" minContentHeight={height} maxContentHeight={height}>
        <GtkListView ref={listRef} model={model} {...props} />
    </GtkScrolledWindow>
);

const getList = (): Gtk.ListView => {
    if (listRef.current === null) {
        throw new Error("The list was not mounted");
    }

    return listRef.current;
};

const getAdjustment = (): Gtk.Adjustment => screen.getByName("rows", { as: Gtk.ScrolledWindow }).getVadjustment();

const getScrollAfter = async (action: (list: Gtk.ListView) => void): Promise<number> => {
    await act(() => {
        action(getList());
    });

    await frames(getList(), 5);

    return getAdjustment().getValue();
};

const getRowHeight = (text: string): number => screen.getByText(text).getParent()?.getHeight() ?? 0;

const getFirstRow = (): string | null => {
    const picked = screen.getByName("rows").pick(100, 20, Gtk.PickFlags.DEFAULT);
    const label = picked instanceof Gtk.Label ? picked : picked?.getFirstChild();

    return label instanceof Gtk.Label ? label.getLabel() : null;
};

describe.each(views)("%s", (_name, View) => {
    it.each([1, 2, 3])("opens at the row the app scrolls to in layout pass %i of its first frame", async (pass) => {
        await render(<OpenedAtRow View={View} pass={pass} />);

        await waitFor(() => {
            expect(screen.getByText(`Row ${String(ROW)}`)).toBeVisible();
        });

        expect(screen.getByName("rows", { as: Gtk.ScrolledWindow }).getVadjustment().getValue()).toBeGreaterThan(0);
    });
});

const listRef = createRef<Gtk.ListView>();

describe.runIf(future.v3UseGlitter)("the place of a list view", () => {
    it("stays when a row that fills the view grows", async () => {
        await render(<List factory={rowsWithTallOne()} />);

        const before = await getScrollAfter(() => {
            getAdjustment().setValue(1300);
        });

        const after = await getScrollAfter(() => {
            screen.getByText(`Row ${String(TALL_ROW)}`).setSizeRequest(-1, 3000);
        });

        expect(before).toBe(1300);
        expect(after).toBe(before);
    });

    it("keeps a focused button of a tall row in view after the user scrolled to the end and back", async () => {
        await render(
            <List
                height={400}
                factory={<ItemFactory renderItem={renderTallRow} />}
                model={<GtkNoSelection model={<GtkStringList strings={rows.slice(0, 5)} />} />}
            />,
        );

        for (let step = 15; step >= 0; step--) {
            await getScrollAfter(() => {
                getAdjustment().setValue(step * 100);
            });
        }

        const copy = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Copy" });

        await getScrollAfter(() => {
            copy.grabFocus();
        });

        const [, bounds] = copy.computeBounds(getList());
        expect(copy).toHaveFocus();
        expect(bounds.getY()).toBeGreaterThanOrEqual(0);
        expect(bounds.getY()).toBeLessThan(400);
    });

    it("stays when the app scrolls to a row with vertical scrolling turned off", async () => {
        await render(<List factory={evenRows()} />);

        const value = await getScrollAfter((list) => {
            const scroll = new Gtk.ScrollInfo();
            scroll.setEnableVertical(false);
            list.scrollTo(ROW, Gtk.ListScrollFlags.NONE, scroll);
        });

        expect(value).toBe(0);
    });

    it("goes back to the edge with End and Home when the focus is there already", async () => {
        await render(<List factory={evenRows()} />);
        getList().grabFocus();

        const pressFrom = async (key: string, value: number): Promise<number> => {
            await getScrollAfter(() => {
                getAdjustment().setValue(value);
            });

            await userEvent.keyboard(`{${key}}`);
            await frames(getList(), 5);

            return getAdjustment().getValue();
        };

        const end = await pressFrom("End", 0);
        expect(end).toBeGreaterThan(2000);
        await expect(pressFrom("End", 2000)).resolves.toBe(end);
        await expect(pressFrom("Home", 2000)).resolves.toBe(0);
        await expect(pressFrom("Home", 2000)).resolves.toBe(0);
    });

    it("stays at the first row when the view shrinks", async () => {
        const factory = evenRows();
        const { rerender } = await render(<List factory={factory} />);

        await getScrollAfter((list) => {
            list.scrollTo(3, Gtk.ListScrollFlags.FOCUS, null);
        });

        await rerender(<List factory={factory} height={VIEW_HEIGHT - 50} />);
        await expect(getScrollAfter(() => undefined)).resolves.toBe(0);
    });

    it("is the next row that remains when a filter hides the first one in view", async () => {
        const isKept = (row: number): boolean => row < 100 || row > 220 || (row < 200 && row % 2 === 1);

        const filtered = (isFiltering: boolean): ReactNode => (
            <List
                factory={evenRows()}
                model={
                    <GtkNoSelection
                        model={
                            <GtkFilterListModel
                                model={<GtkStringList strings={rows} />}
                                filter={
                                    <GtkCustomFilter
                                        filterFunc={(item) =>
                                            !isFiltering ||
                                            (item instanceof Gtk.StringObject &&
                                                isKept(Number(item.getString().slice("Row ".length))))
                                        }
                                    />
                                }
                            />
                        }
                    />
                }
            />
        );

        const { rerender } = await render(filtered(false));

        for (const position of [rows.length - 1, ROW]) {
            await getScrollAfter((list) => {
                list.scrollTo(position, Gtk.ListScrollFlags.NONE, null);
            });
        }

        expect(getFirstRow()).toBe("Row 200");
        await rerender(filtered(true));
        await frames(getList(), 5);
        expect(getFirstRow()).toBe("Row 221");
    });
});

describe.runIf(future.v3UseGlitter)("the rows that a list view makes", () => {
    it("are about as many as the rows that scroll past", async () => {
        const onBind = vi.fn();
        await render(<List factory={sizedRows(() => 200, onBind)} />);
        const height = getRowHeight("Row 0");

        await getScrollAfter(() => {
            getAdjustment().setValue(height * ROW);
        });

        await getScrollAfter(() => {
            getAdjustment().setValue(height * (ROW + 1));
        });

        onBind.mockClear();

        for (let step = 1; step <= 20; step++) {
            await getScrollAfter(() => {
                getAdjustment().setValue(height * (ROW + 1 + step / 4));
            });
        }

        expect(onBind.mock.calls.length).toBeLessThan(15);
    });

    it("fill a wide horizontal grid view", async () => {
        const gridRef = createRef<Gtk.GridView>();

        await render(
            <GtkScrolledWindow minContentWidth={1200}>
                <GtkGridView
                    ref={gridRef}
                    orientation={Gtk.Orientation.HORIZONTAL}
                    minColumns={7}
                    maxColumns={7}
                    model={<GtkNoSelection model={<GtkStringList strings={rows.keys().map(String).toArray()} />} />}
                    factory={factory}
                />
            </GtkScrolledWindow>,
        );

        const grid = gridRef.current;

        const ends = screen.getAllByText(/^\d+$/).map((label) => {
            const [, bounds] = label.computeBounds(grid ?? label);

            return bounds.getX() + bounds.getWidth();
        });

        expect(Math.max(...ends)).toBeGreaterThan(1100);
    });
});
