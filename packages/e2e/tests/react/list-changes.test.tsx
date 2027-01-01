import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkCustomSorter,
    GtkListView,
    type GtkListViewProps,
    GtkMultiSelection,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkSignalListItemFactory,
    GtkSortListModel,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { getHandle, t } from "@gtkx/runtime/internal";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { frames } from "../helpers/frames.js";

const listRef = createRef<Gtk.ListView>();
const namesRef = createRef<Gtk.StringList>();
const selectionRef = createRef<Gtk.MultiSelection>();

const checkRelation = t.bind(
    "libgtk-4.so.1",
    "gtk_test_accessible_check_relation",
    [t.object(), t.int32, t.int32],
    t.string("full"),
);

const labels = (
    <GtkSignalListItemFactory
        onBind={(item) => {
            if (item instanceof Gtk.ListItem) {
                item.setChild(new Gtk.Label({ label: getText(item.getItem()), heightRequest: 40 }));
            }
        }}
    />
);

const getText = (item: unknown): string => (item instanceof Gtk.StringObject ? item.getString() : "");
const getSection = (item: unknown): string => getText(item).split(" ", 1).join();
const compareSections = (a: unknown, b: unknown): number => getSection(a).localeCompare(getSection(b));

const List = (props: GtkListViewProps): ReactNode => (
    <GtkScrolledWindow minContentHeight={300} maxContentHeight={300}>
        <GtkListView ref={listRef} factory={labels} {...props} />
    </GtkScrolledWindow>
);

const mounted = <T,>({ current }: { current: T | null }): T => {
    if (current === null) {
        throw new Error("Expected the object to be mounted");
    }

    return current;
};

const inList = async (action: (list: Gtk.ListView) => void): Promise<void> => {
    const list = mounted(listRef);

    await act(() => {
        action(list);
    });

    await frames(list, 3);
};

const spliceNames = (position: number, removed: number, added: string[]): Promise<void> =>
    inList(() => {
        mounted(namesRef).splice(position, removed, added);
    });

const getSelectedNames = (): string[] => {
    const model = mounted(selectionRef);

    return Array.from({ length: model.getNItems() }, (_, position) => position)
        .filter((position) => model.isSelected(position))
        .map((position) => getText(model.getItem(position)));
};

const getRows = (): Gtk.Widget[] => {
    const rows: Gtk.Widget[] = [];

    for (let row = mounted(listRef).getFirstChild(); row !== null; row = row.getNextSibling()) {
        rows.push(row);
    }

    return rows;
};

const getTexts = (): string[] =>
    getRows().map((row) => {
        const child = row.getFirstChild();

        return child instanceof Gtk.Label ? child.getLabel() : "";
    });

const sectionNames = (sizes: Record<string, number>): string[] =>
    Object.entries(sizes).flatMap(([section, size]) =>
        Array.from({ length: size }, (_, index) => `${section} ${String(index)}`),
    );

const renderSections = async (names: string[]): Promise<Map<string, Gtk.ListHeader>> => {
    const headers = new Map<string, Gtk.ListHeader>();

    await render(
        <List
            model={
                <GtkNoSelection
                    model={
                        <GtkSortListModel
                            model={<GtkStringList ref={namesRef} strings={names} />}
                            sectionSorter={<GtkCustomSorter sortFunc={compareSections} />}
                        />
                    }
                />
            }
            headerFactory={
                <GtkSignalListItemFactory
                    onBind={(header) => {
                        if (header instanceof Gtk.ListHeader) {
                            const section = getSection(header.getItem());
                            header.setChild(new Gtk.Label({ label: `Section ${section}` }));
                            headers.set(section, header);
                        }
                    }}
                />
            }
        />,
    );

    return headers;
};

describe.runIf(future.v3UseGlitter)("a list view whose items change", () => {
    it("lets the handler that hears of a new row select it", async () => {
        await render(
            <List
                model={
                    <GtkMultiSelection
                        ref={selectionRef}
                        model={<GtkStringList ref={namesRef} strings={["Ada", "Alan"]} />}
                        onItemsChanged={(position, _removed, _added, model) => {
                            model.selectItem(position, true);
                        }}
                    />
                }
            />,
        );

        await spliceNames(2, 0, ["Grace"]);
        expect(getSelectedNames()).toEqual(["Grace"]);
    });

    it("lets the handler that hears of a new row scroll to it and focus it", async () => {
        await render(
            <List
                model={
                    <GtkNoSelection
                        model={<GtkStringList ref={namesRef} strings={sectionNames({ A: 50 })} />}
                        onItemsChanged={(position) => {
                            listRef.current?.scrollTo(position, Gtk.ListScrollFlags.FOCUS, null);
                        }}
                    />
                }
            />,
        );

        await spliceNames(50, 0, ["Grace"]);
        expect(screen.getByText("Grace")).toBeVisible();
        expect(screen.getByText("Grace").getParent()).toHaveFocus();
    });

    it("shows the rows that a handler adds when it hears that others went away", async () => {
        const onItemsChanged = vi.fn();

        await render(
            <List
                model={
                    <GtkNoSelection
                        model={<GtkStringList ref={namesRef} strings={sectionNames({ A: 20, B: 3 })} />}
                        onItemsChanged={onItemsChanged}
                    />
                }
            />,
        );

        onItemsChanged.mockImplementationOnce(() => namesRef.current?.splice(0, 0, ["Ada", "Alan"]));
        await spliceNames(0, 20, []);
        expect(getTexts()).toEqual(["Ada", "Alan", "B 0", "B 1", "B 2"]);
    });

    it("has no row left once a handler that hears of fewer rows takes its model away", async () => {
        await render(
            <List
                model={
                    <GtkNoSelection
                        model={<GtkStringList ref={namesRef} strings={sectionNames({ A: 20 })} />}
                        onItemsChanged={() => listRef.current?.setModel(null)}
                    />
                }
            />,
        );

        await spliceNames(10, 5, []);
        expect(getRows()).toEqual([]);
    });

    it("gives its rows their new position among the rows", async () => {
        await render(
            <List model={<GtkNoSelection model={<GtkStringList ref={namesRef} strings={["Ada", "Grace"]} />} />} />,
        );

        await spliceNames(1, 0, ["Alan", "Edsger"]);

        const mismatches = getRows().map((row, index) =>
            checkRelation(getHandle(row), Gtk.AccessibleRelation.POS_IN_SET, index + 1),
        );

        expect(mismatches).toEqual([null, null, null, null]);
    });

    it("gives every header in view its new range", async () => {
        const headers = await renderSections(sectionNames({ A: 2, B: 2, C: 2 }));
        await spliceNames(0, 0, ["A new"]);
        expect(["A", "B", "C"].map((section) => headers.get(section)?.getStart())).toEqual([0, 3, 5]);
    });

    it("shows the header of a section once after a change above the rows in view", async () => {
        const sections = Array.from({ length: 100 }, (_, index) => `S${String(index).padStart(2, "0")}`);
        await renderSections(sections.flatMap((section) => sectionNames({ [section]: 10 })));

        await inList((list) => {
            list.scrollTo(900, Gtk.ListScrollFlags.NONE, null);
        });

        await spliceNames(15, 840, ["S01 new", "S01 newer", "S01 newest"]);
        const headers = getTexts().filter((text) => text.startsWith("Section"));
        expect(headers).toEqual([...new Set(headers)]);
    });
});

describe.runIf(future.v3UseGlitter)("a list view", () => {
    it("keeps a header before its rows among its children when the user scrolls up", async () => {
        await renderSections(sectionNames({ A: 100, B: 100, C: 100, D: 100, E: 100, F: 100 }));

        for (const position of [599, 205, 198]) {
            await inList((list) => {
                list.scrollTo(position, Gtk.ListScrollFlags.NONE, null);
            });
        }

        const texts = getTexts();
        expect(texts.indexOf("Section C")).toBe(texts.indexOf("C 0") - 1);
    });

    it("starts the range of a Shift+click at the row that the app selected", async () => {
        await render(
            <List
                model={
                    <GtkMultiSelection
                        ref={selectionRef}
                        model={<GtkStringList strings={["1", "2", "3", "4", "5", "6"]} />}
                    />
                }
            />,
        );

        await userEvent.click(screen.getByText("2"));

        await inList(() => {
            mounted(selectionRef).selectItem(5, true);
        });

        await userEvent.keyboard("{Shift>}");
        await userEvent.click(screen.getByText("5"));
        await userEvent.keyboard("{/Shift}");
        expect(getSelectedNames()).toEqual(["5", "6"]);
    });

    it("gives its rows a selected state only when they can be selected", async () => {
        const strings = <GtkStringList strings={["Ada"]} />;
        const { rerender } = await render(<List model={<GtkMultiSelection model={strings} />} />);
        const hasState = () => getRows().map((row) => Gtk.testAccessibleHasState(row, Gtk.AccessibleState.SELECTED));
        expect(hasState()).toEqual([true]);
        await rerender(<List model={<GtkNoSelection model={strings} />} />);
        await frames(mounted(listRef), 3);
        expect(hasState()).toEqual([false]);
    });

    it("gives no selected state to a row that cannot be selected", async () => {
        const factory = (
            <GtkSignalListItemFactory
                onBind={(item) => {
                    if (item instanceof Gtk.ListItem) {
                        item.setSelectable(item.getPosition() !== 1);
                    }
                }}
            />
        );

        await render(
            <List
                factory={factory}
                model={<GtkMultiSelection model={<GtkStringList strings={["Ada", "Alan"]} />} />}
            />,
        );

        const hasState = getRows().map((row) => Gtk.testAccessibleHasState(row, Gtk.AccessibleState.SELECTED));
        expect(hasState).toEqual([true, false]);
    });
});
