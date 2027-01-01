import type * as GObject from "@gtkx/gi/gobject";
import type { ReactNode, Ref } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwComboRow } from "@gtkx/jsx/adw";
import {
    GtkColumnView,
    GtkColumnViewColumn,
    GtkDropDown,
    GtkListBox,
    GtkListView,
    GtkScrolledWindow,
    GtkSignalListItemFactory,
} from "@gtkx/jsx/gtk";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

type RowHandler = () => void;

type FactoryProps = {
    onBind?: ((listItem: Gtk.ListItem) => void) | undefined;
    onUnbind?: RowHandler | undefined;
    onMap?: RowHandler | undefined;
    onSelected?: RowHandler | undefined;
};

type ListProps = FactoryProps & { model: Gtk.SelectionModel; ref?: Ref<Gtk.ListView> };
type TableProps = FactoryProps & { model: Gtk.SelectionModel; factoryKey: string };

const ROW_COUNT = 1000;
const KEPT_ROWS = ["Row 0", "Row 1"];

const rowNames = (count: number, prefix = "Row"): string[] =>
    Array.from({ length: count }, (_, index) => `${prefix} ${String(index)}`);

const keepFirstRows = (strings: Gtk.StringList): void => {
    strings.splice(KEPT_ROWS.length, strings.getNItems() - KEPT_ROWS.length, null);
};

const callOnce = (handler: RowHandler): { arm: () => void; run: RowHandler } => {
    let isArmed = false;

    return {
        arm: () => {
            isArmed = true;
        },
        run: () => {
            if (isArmed) {
                isArmed = false;
                handler();
            }
        },
    };
};

const factoryHandlers = ({ onBind, onUnbind, onMap, onSelected }: FactoryProps) => ({
    onSetup: (object: GObject.Object) => {
        const label = new Gtk.Label();

        if (onMap !== undefined) {
            label.connect("map", onMap);
        }

        if (onSelected !== undefined) {
            object.connect("notify::selected", onSelected);
        }

        (object as Gtk.ListItem).setChild(label);
    },
    onBind: (object: GObject.Object) => {
        const listItem = object as Gtk.ListItem;
        (listItem.getChild() as Gtk.Label).setLabel((listItem.getItem() as Gtk.StringObject).getString());
        onBind?.(listItem);
    },
    onUnbind: () => {
        onUnbind?.();
    },
});

const List = ({ model, ref, ...handlers }: ListProps): ReactNode => (
    <GtkScrolledWindow minContentWidth={240} minContentHeight={200}>
        <GtkListView ref={ref} model={model} factory={<GtkSignalListItemFactory {...factoryHandlers(handlers)} />} />
    </GtkScrolledWindow>
);

const Table = ({ model, factoryKey, ...handlers }: TableProps): ReactNode => (
    <GtkScrolledWindow minContentWidth={240} minContentHeight={200}>
        <GtkColumnView model={model}>
            <GtkColumnViewColumn
                title="Name"
                factory={<GtkSignalListItemFactory key={factoryKey} {...factoryHandlers(handlers)} />}
            />
        </GtkColumnView>
    </GtkScrolledWindow>
);

const getLabels = (): string[] =>
    screen.getAllByText(/^(New|Row) /).map((widget) => (widget instanceof Gtk.Label ? widget.getLabel() : ""));

const expectRows = async (rows: string[]): Promise<void> => {
    await waitFor(() => {
        expect(getLabels()).toEqual(rows);
    });
};

describe("Handlers of a list's rows", () => {
    it("lets onBind remove rows while the list scrolls", async () => {
        const strings = Gtk.StringList.new(rowNames(ROW_COUNT));
        const ref = createRef<Gtk.ListView>();

        const { arm, run } = callOnce(() => {
            keepFirstRows(strings);
        });

        await render(<List ref={ref} model={Gtk.NoSelection.new(strings)} onBind={run} />);
        arm();

        await act(() => {
            const adjustment = ref.current?.getVadjustment();
            adjustment?.setValue(adjustment.getUpper());
        });

        await expectRows(KEPT_ROWS);
    });

    it("lets onBind remove rows while the focus moves into the list", async () => {
        const strings = Gtk.StringList.new(rowNames(ROW_COUNT));
        const ref = createRef<Gtk.ListView>();

        const { arm, run } = callOnce(() => {
            keepFirstRows(strings);
        });

        await render(<List ref={ref} model={Gtk.SingleSelection.new(strings)} onBind={run} />);
        arm();

        await act(() => {
            ref.current?.scrollTo(ROW_COUNT - 1, Gtk.ListScrollFlags.FOCUS, null);
        });

        await expectRows(KEPT_ROWS);
    });

    it("lets onBind remove rows while all rows are replaced", async () => {
        const strings = Gtk.StringList.new(rowNames(ROW_COUNT));

        const { arm, run } = callOnce(() => {
            keepFirstRows(strings);
        });

        await render(<List model={Gtk.NoSelection.new(strings)} onBind={run} />);
        arm();

        await act(() => {
            strings.splice(0, ROW_COUNT, rowNames(ROW_COUNT, "New"));
        });

        await expectRows(["New 0", "New 1"]);
    });

    it.each([
        ["drop-down", GtkDropDown],
        ["combo row", AdwComboRow],
    ])("lets onBind remove rows while all rows of a %s are replaced", async (_name, Choice) => {
        const strings = Gtk.StringList.new(rowNames(ROW_COUNT));

        const { arm, run } = callOnce(() => {
            keepFirstRows(strings);
        });

        await render(
            <GtkListBox>
                <Choice model={strings} factory={<GtkSignalListItemFactory {...factoryHandlers({ onBind: run })} />} />
            </GtkListBox>,
        );

        arm();

        await act(() => {
            strings.splice(0, ROW_COUNT, rowNames(ROW_COUNT, "New"));
        });

        await expectRows(["New 0"]);
    });

    it("lets onBind remove a row before the one it binds", async () => {
        const strings = Gtk.StringList.new(rowNames(5));

        const { arm, run } = callOnce(() => {
            strings.remove(0);
        });

        await render(<List model={Gtk.NoSelection.new(strings)} onBind={run} />);
        arm();

        await act(() => {
            strings.splice(0, 5, rowNames(5, "New"));
        });

        await expectRows(["New 1", "New 2", "New 3", "New 4"]);
    });

    it("lets onBind add rows", async () => {
        const strings = Gtk.StringList.new(rowNames(2));

        const { arm, run } = callOnce(() => {
            strings.splice(0, 0, ["New first"]);
            strings.append("New last");
        });

        await render(<List model={Gtk.NoSelection.new(strings)} onBind={run} />);
        arm();

        await act(() => {
            strings.append("Row 2");
        });

        await expectRows(["New first", "Row 0", "Row 1", "Row 2", "New last"]);
    });

    it("lets onBind add rows each time it binds the last one", async () => {
        const names = rowNames(8);
        const strings = Gtk.StringList.new(names.slice(0, 2));

        const addRows = (listItem: Gtk.ListItem): void => {
            const count = strings.getNItems();

            if (count < names.length && listItem.getPosition() === count - 1) {
                strings.splice(count, 0, names.slice(count, count + 2));
            }
        };

        await render(<List model={Gtk.NoSelection.new(strings)} onBind={addRows} />);
        await expectRows(names);
    });

    it("lets a map handler of a row's widget remove rows", async () => {
        const strings = Gtk.StringList.new(rowNames(ROW_COUNT));
        const ref = createRef<Gtk.ListView>();

        const { arm, run } = callOnce(() => {
            keepFirstRows(strings);
        });

        await render(<List ref={ref} model={Gtk.NoSelection.new(strings)} onMap={run} />);
        arm();

        await act(() => {
            const adjustment = ref.current?.getVadjustment();
            adjustment?.setValue(adjustment.getUpper());
        });

        await expectRows(KEPT_ROWS);
    });

    it("lets a notify handler connected to a list item remove rows", async () => {
        const strings = Gtk.StringList.new(rowNames(ROW_COUNT));
        const model = Gtk.MultiSelection.new(strings);

        const { arm, run } = callOnce(() => {
            keepFirstRows(strings);
        });

        await render(<List model={model} onSelected={run} />);
        arm();

        await act(() => {
            model.selectRange(5, 12, true);
        });

        await expectRows(KEPT_ROWS);
    });

    it("lets onUnbind remove rows when a column gets another factory", async () => {
        const strings = Gtk.StringList.new(rowNames(ROW_COUNT));
        const model = Gtk.NoSelection.new(strings);

        const { arm, run } = callOnce(() => {
            keepFirstRows(strings);
        });

        const { rerender } = await render(<Table model={model} factoryKey="first" onUnbind={run} />);
        arm();
        await rerender(<Table model={model} factoryKey="second" onUnbind={run} />);
        await expectRows(KEPT_ROWS);
    });

    it("calls onBind while the list changes", async () => {
        const strings = Gtk.StringList.new(rowNames(2));
        let bound = 0;

        await render(
            <List
                model={Gtk.NoSelection.new(strings)}
                onBind={() => {
                    bound += 1;
                }}
            />,
        );

        const before = bound;
        let after = before;

        await act(() => {
            strings.append("Row 2");
            after = bound;
        });

        expect(after).toBe(before + 1);
    });

    it("reports a change by onBind once to each handler of the model", async () => {
        const strings = Gtk.StringList.new(rowNames(ROW_COUNT));
        const model = Gtk.NoSelection.new(strings);
        const ref = createRef<Gtk.ListView>();
        const counts = { earlier: ROW_COUNT, later: ROW_COUNT };

        const { arm, run } = callOnce(() => {
            keepFirstRows(strings);
        });

        model.connect("items-changed", (_position, removed, added) => {
            counts.earlier += added - removed;
        });

        await render(<List ref={ref} model={model} onBind={run} />);

        model.connect("items-changed", (_position, removed, added) => {
            counts.later += added - removed;
        });

        arm();

        await act(() => {
            ref.current?.scrollTo(ROW_COUNT - 1, Gtk.ListScrollFlags.NONE, null);
        });

        await expectRows(KEPT_ROWS);
        expect(counts).toEqual({ earlier: KEPT_ROWS.length, later: KEPT_ROWS.length });
    });
});
