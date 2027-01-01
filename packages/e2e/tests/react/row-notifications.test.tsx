import type { ReactNode, Ref } from "react";
import { useHeaderFactory, useItemFactory } from "@gtkx/components";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkLabel,
    GtkListView,
    GtkScrolledWindow,
    GtkSignalListItemFactory,
} from "@gtkx/jsx/gtk";
import { flushSync, useSignal } from "@gtkx/react";
import { getClassType } from "@gtkx/runtime";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, useMemo, useState } from "react";
import { describe, expect, it } from "vitest";

type SelectedHandler = (listItem: Gtk.ListItem) => void;
type LabelProps = { item: Gtk.StringObject; listItem: Gtk.ListItem; onSelected?: SelectedHandler | undefined };
type HeaderProps = { listHeader: Gtk.ListHeader; onEndChanged: () => void };
type TableRowProps = { row: Gtk.ColumnViewRow; onSelected: () => void };
type TableProps = { model: Gtk.MultiSelection; onSelected: () => void };

type ListProps = {
    model: Gtk.MultiSelection;
    onSelected?: SelectedHandler;
    onHeaderEndChanged?: () => void;
    shouldRecycle?: boolean;
    ref?: Ref<Gtk.ListView>;
};

const KEPT_ITEMS = ["Item 0", "Item 1"];

const createStrings = (count: number): Gtk.StringList =>
    Gtk.StringList.new(Array.from({ length: count }, (_, index) => `Item ${String(index)}`));

const keepFirstItems = (strings: Gtk.StringList): void => {
    strings.splice(KEPT_ITEMS.length, strings.getNItems() - KEPT_ITEMS.length, null);
};

const ItemLabel = ({ item, listItem, onSelected }: LabelProps): ReactNode => {
    const [isSelected, setIsSelected] = useState(listItem.getSelected());

    useSignal(listItem, "notify::selected", () => {
        setIsSelected(listItem.getSelected());
        onSelected?.(listItem);
    });

    return <GtkLabel label={isSelected ? `${item.getString()} (selected)` : item.getString()} />;
};

const Header = ({ listHeader, onEndChanged }: HeaderProps): ReactNode => {
    useSignal(listHeader, "notify::end", onEndChanged);

    return <GtkLabel label="Header" />;
};

const List = ({ model, onSelected, onHeaderEndChanged, shouldRecycle, ref }: ListProps): ReactNode => {
    const [factory, cells] = useItemFactory(
        ({ item, listItem }) => <ItemLabel item={item} listItem={listItem} onSelected={onSelected} />,
        { itemClass: Gtk.StringObject, shouldRecycle },
    );

    const [headerFactory, headers] = useHeaderFactory(({ listHeader }) => (
        <Header listHeader={listHeader} onEndChanged={() => onHeaderEndChanged?.()} />
    ));

    return (
        <>
            <GtkScrolledWindow minContentWidth={240} minContentHeight={200}>
                <GtkListView
                    ref={ref}
                    model={model}
                    factory={factory}
                    headerFactory={onHeaderEndChanged === undefined ? null : headerFactory}
                />
            </GtkScrolledWindow>
            {cells}
            {headers}
        </>
    );
};

const TableRow = ({ row, onSelected }: TableRowProps): ReactNode => {
    useSignal(row, "notify::selected", onSelected);

    return null;
};

const Table = ({ model, onSelected }: TableProps): ReactNode => {
    const [rows, setRows] = useState<Gtk.ColumnViewRow[]>([]);

    const [factory, cells] = useItemFactory(({ item, listItem }) => <ItemLabel item={item} listItem={listItem} />, {
        itemClass: Gtk.StringObject,
    });

    const addRow = (row: unknown): void => {
        if (row instanceof Gtk.ColumnViewRow) {
            setRows((previous) => [...previous, row]);
        }
    };

    return (
        <>
            <GtkScrolledWindow minContentWidth={240} minContentHeight={200}>
                <GtkColumnView model={model} rowFactory={<GtkSignalListItemFactory onSetup={addRow} />}>
                    <GtkColumnViewColumn title="Name" factory={factory} />
                </GtkColumnView>
            </GtkScrolledWindow>
            {cells}
            {rows.map((row, index) => (
                <TableRow key={index} row={row} onSelected={onSelected} />
            ))}
        </>
    );
};

const getLabels = (): string[] =>
    screen.getAllByText(/^Item/).map((widget) => (widget instanceof Gtk.Label ? widget.getLabel() : ""));

const expectKeptItems = async (): Promise<void> => {
    await waitFor(() => {
        expect(getLabels()).toEqual(KEPT_ITEMS);
    });
};

describe("useSignal (list row notifications)", () => {
    it("lets a handler of a list item change the model of the list", async () => {
        const strings = createStrings(30);
        const model = Gtk.MultiSelection.new(strings);

        await render(
            <List
                model={model}
                onSelected={() => {
                    keepFirstItems(strings);
                }}
            />,
        );

        await act(() => {
            model.selectRange(5, 12, true);
        });

        await expectKeptItems();
    });

    it("lets a handler of a list header change the model of the list", async () => {
        const strings = createStrings(30);
        const sections = Gio.ListStore.new(getClassType(Gtk.StringList));
        sections.append(strings);

        await render(
            <List
                model={Gtk.MultiSelection.new(Gtk.FlattenListModel.new(sections))}
                onHeaderEndChanged={() => {
                    keepFirstItems(strings);
                }}
            />,
        );

        await act(() => {
            strings.splice(10, 0, ["Item"]);
        });

        await expectKeptItems();
    });

    it("lets a handler of a column view's row change the model of the view", async () => {
        const strings = createStrings(30);
        const model = Gtk.MultiSelection.new(strings);

        await render(
            <Table
                model={model}
                onSelected={() => {
                    keepFirstItems(strings);
                }}
            />,
        );

        await act(() => {
            model.selectRange(5, 12, true);
        });

        await expectKeptItems();
    });

    it.each([
        ["React state", (update: () => void) => update()],
        ["flushSync", flushSync],
    ])("lets a handler replace the model of the list with %s", async (_, apply) => {
        const viewRef = createRef<Gtk.ListView>();

        const Page = (): ReactNode => {
            const [count, setCount] = useState(30);
            const model = useMemo(() => Gtk.MultiSelection.new(createStrings(count)), [count]);

            return (
                <List
                    ref={viewRef}
                    model={model}
                    onSelected={() => {
                        apply(() => {
                            setCount(KEPT_ITEMS.length);
                        });
                    }}
                />
            );
        };

        await render(<Page />);

        await act(() => {
            viewRef.current?.getModel()?.selectRange(5, 12, true);
        });

        await expectKeptItems();
    });

    it("calls a handler with the new value", async () => {
        const model = Gtk.MultiSelection.new(createStrings(3));
        const seen: [number, boolean][] = [];

        await render(
            <List
                model={model}
                onSelected={(listItem) => {
                    seen.push([listItem.getPosition(), listItem.getSelected()]);
                }}
            />,
        );

        await act(() => {
            model.selectItem(1, true);
        });

        await act(() => {
            model.unselectItem(1);
        });

        expect(seen).toEqual([
            [1, true],
            [1, false],
        ]);
    });

    it("calls a handler whose row shows another item by then", async () => {
        const model = Gtk.MultiSelection.new(createStrings(1000));
        const viewRef = createRef<Gtk.ListView>();
        await render(<List ref={viewRef} model={model} shouldRecycle />);

        await act(() => {
            model.selectAll();
            viewRef.current?.scrollTo(900, Gtk.ListScrollFlags.NONE, null);
        });

        const labels = getLabels();
        expect(labels).toContain("Item 900 (selected)");
        expect(labels.filter((label) => !label.endsWith("(selected)"))).toEqual([]);
    });

    it("calls no handler once its component has unmounted", async () => {
        const model = Gtk.MultiSelection.new(createStrings(3));
        const seen: number[] = [];

        const Page = (): ReactNode => {
            const [isShown, setIsShown] = useState(true);

            const selectAndClose = (): void => {
                model.selectAll();

                flushSync(() => {
                    setIsShown(false);
                });
            };

            return (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkButton label="Close" onClicked={selectAndClose} />
                    {isShown && (
                        <List
                            model={model}
                            onSelected={(listItem) => {
                                seen.push(listItem.getPosition());
                            }}
                        />
                    )}
                </GtkBox>
            );
        };

        await render(<Page />);
        await userEvent.click(screen.getByText("Close"));
        expect(screen.queryByText("Item 0")).toBeNull();
        expect(seen).toEqual([]);
    });
});
