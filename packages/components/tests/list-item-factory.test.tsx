import { ListItemFactory, type ListItemRenderer, type ListRowPropsResolver } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkButton,
    GtkDropDown,
    GtkFilterListModel,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkSearchEntry,
    GtkStringFilter,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { getClassType } from "@gtkx/runtime";
import { act, render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { type ReactElement, type ReactNode, Suspense, use, useState } from "react";
import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";

type NativeStringListProps = {
    strings: string[];
    renderItem: ListItemRenderer<Gtk.StringObject>;
    rowProps?: ListRowPropsResolver<Gtk.StringObject> | undefined;
    search?: string | undefined;
    estimatedItemHeight?: number | undefined;
    estimatedItemWidth?: number | undefined;
    onList?: ((list: Gtk.StringList | null) => void) | undefined;
    onView?: ((view: Gtk.ListView | null) => void) | undefined;
    maxContentHeight?: number | undefined;
};

const FILTER_STRINGS = ["alpha", "beta", "alpha"];
const MUTABLE_STRINGS = ["alpha", "beta"];
const SINGLE_STRING = ["alpha"];
const LARGE_STRINGS = Array.from({ length: 2000 }, (_, index) => `Item ${String(index)}`);

const renderIndexedString: ListItemRenderer<Gtk.StringObject> = ({ item, index }) => (
    <GtkLabel>{`${String(index)}:${item.getString()}`}</GtkLabel>
);

const renderEmptyString: ListItemRenderer<Gtk.StringObject> = () => null;

function NativeStringList({
    strings,
    renderItem,
    rowProps,
    search = "",
    estimatedItemHeight,
    estimatedItemWidth,
    onList,
    onView,
    maxContentHeight,
}: NativeStringListProps): ReactNode {
    const [expression] = useState(() => Gtk.PropertyExpression.new(getClassType(Gtk.StringObject), null, "string"));

    return (
        <GtkScrolledWindow minContentWidth={240} minContentHeight={120} maxContentHeight={maxContentHeight}>
            <GtkListView
                ref={onView}
                model={
                    <GtkNoSelection
                        model={
                            <GtkFilterListModel
                                filter={
                                    <GtkStringFilter
                                        expression={expression}
                                        ignoreCase
                                        matchMode={Gtk.StringFilterMatchMode.SUBSTRING}
                                        search={search}
                                    />
                                }
                                model={<GtkStringList ref={onList} strings={strings} />}
                            />
                        }
                    />
                }
                factory={
                    <ListItemFactory<Gtk.StringObject>
                        estimatedItemHeight={estimatedItemHeight}
                        estimatedItemWidth={estimatedItemWidth}
                        renderItem={renderItem}
                        rowProps={rowProps}
                    />
                }
            />
        </GtkScrolledWindow>
    );
}

function SearchFixture(): ReactNode {
    const [search, setSearch] = useState("");

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkSearchEntry
                placeholderText="Filter strings"
                text={search}
                onSearchChanged={(entry) => {
                    setSearch(entry.getText());
                }}
            />
            <NativeStringList strings={FILTER_STRINGS} search={search} renderItem={renderIndexedString} />
        </GtkBox>
    );
}

function StatefulString({ value }: { value: string }): ReactNode {
    const [initial] = useState(value);

    return <GtkLabel>{`${value}:${initial}`}</GtkLabel>;
}

const renderStatefulString: ListItemRenderer<Gtk.StringObject> = ({ item }) => (
    <StatefulString value={item.getString() ?? ""} />
);

function MutationFixture(): ReactNode {
    const [list, setList] = useState<Gtk.StringList | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkBox>
                <GtkButton
                    label="Replace first"
                    sensitive={list !== null}
                    onClicked={() => {
                        list?.splice(0, 1, ["gamma"]);
                    }}
                />
                <GtkButton
                    label="Clear strings"
                    sensitive={list !== null}
                    onClicked={() => {
                        if (list !== null) {
                            list.splice(0, list.getNItems(), null);
                        }
                    }}
                />
                <GtkButton
                    label="Append string"
                    sensitive={list !== null}
                    onClicked={() => {
                        list?.append("delta");
                    }}
                />
            </GtkBox>
            <NativeStringList strings={MUTABLE_STRINGS} renderItem={renderStatefulString} onList={setList} />
        </GtkBox>
    );
}

function RendererFixture(): ReactNode {
    const [shouldShowIndex, setShouldShowIndex] = useState(false);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton
                label="Show indexes"
                onClicked={() => {
                    setShouldShowIndex(true);
                }}
            />
            <NativeStringList
                strings={MUTABLE_STRINGS}
                renderItem={({ item, index }) => (
                    <GtkLabel>{shouldShowIndex ? `${String(index)}:${item.getString()}` : item.getString()}</GtkLabel>
                )}
            />
        </GtkBox>
    );
}

function ScrollingFixture(): ReactNode {
    const [view, setView] = useState<Gtk.ListView | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkBox>
                <GtkButton
                    label="Go to last"
                    sensitive={view !== null}
                    onClicked={() => {
                        view?.scrollTo(LARGE_STRINGS.length - 1, Gtk.ListScrollFlags.NONE, null);
                    }}
                />
                <GtkButton
                    label="Go to first"
                    sensitive={view !== null}
                    onClicked={() => {
                        view?.scrollTo(0, Gtk.ListScrollFlags.NONE, null);
                    }}
                />
            </GtkBox>
            <NativeStringList
                strings={LARGE_STRINGS}
                renderItem={renderIndexedString}
                onView={setView}
                maxContentHeight={120}
            />
        </GtkBox>
    );
}

const drawSizedStringList = (size: number, renderItem: ListItemRenderer<Gtk.StringObject>): ReactNode => (
    <NativeStringList
        strings={SINGLE_STRING}
        estimatedItemHeight={size}
        estimatedItemWidth={size}
        renderItem={renderItem}
    />
);

describe("ListItemFactory native models", () => {
    it("renders duplicate model objects and follows filtering with view indexes", async () => {
        await render(<SearchFixture />);
        expect(await screen.findByText("0:alpha")).toBeVisible();
        expect(await screen.findByText("1:beta")).toBeVisible();
        expect(await screen.findByText("2:alpha")).toBeVisible();
        const search = await screen.findByPlaceholderText("Filter strings");
        await userEvent.type(search, "alpha");

        await waitFor(() => {
            expect(screen.getByText("0:alpha")).toBeVisible();
            expect(screen.getByText("1:alpha")).toBeVisible();
            expect(screen.queryByText("1:beta")).toBeNull();
            expect(screen.queryByText("2:alpha")).toBeNull();
        });

        await userEvent.clear(search);
        expect(await screen.findByText("1:beta")).toBeVisible();
        expect(await screen.findByText("2:alpha")).toBeVisible();
    });

    it("does not keep component state across replacement, clearing, and reuse", async () => {
        await render(<MutationFixture />);
        expect(await screen.findByText("alpha:alpha")).toBeVisible();
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Replace first" }));
        expect(await screen.findByText("gamma:gamma")).toBeVisible();
        expect(screen.queryByText("gamma:alpha")).toBeNull();
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Clear strings" }));

        await waitFor(() => {
            expect(screen.queryByText("gamma:gamma")).toBeNull();
            expect(screen.queryByText("beta:beta")).toBeNull();
        });

        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Append string" }));
        expect(await screen.findByText("delta:delta")).toBeVisible();
    });

    it("updates realized rows when the renderItem callback changes", async () => {
        await render(<RendererFixture />);
        expect(await screen.findByText("alpha")).toBeVisible();
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Show indexes" }));
        expect(await screen.findByText("0:alpha")).toBeVisible();
        expect(screen.queryByText("alpha")).toBeNull();
    });

    it("rebinds pooled rows while scrolling a large external model", async () => {
        await render(<ScrollingFixture />);
        expect(await screen.findByText("0:Item 0")).toBeVisible();
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Go to last" }));
        expect(await screen.findByText("1999:Item 1999")).toBeVisible();
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Go to first" }));
        expect(await screen.findByText("0:Item 0")).toBeVisible();
    });

    it("keeps estimated dimensions while rendered content is empty", async () => {
        const { container, rerender } = await render(drawSizedStringList(40, renderIndexedString));
        const row = await within(container).findByRole(Gtk.AccessibleRole.LIST_ITEM);
        expect(await within(container).findByText("0:alpha")).toBeVisible();
        await rerender(drawSizedStringList(40, renderEmptyString));
        expect(within(container).queryByText("0:alpha")).toBeNull();
        const height = row.measure(Gtk.Orientation.VERTICAL, -1)[0];
        const width = row.measure(Gtk.Orientation.HORIZONTAL, -1)[0];
        expect(height).toBeGreaterThanOrEqual(40);
        expect(width).toBeGreaterThanOrEqual(40);
        await rerender(drawSizedStringList(100, renderEmptyString));
        expect(within(container).getByRole(Gtk.AccessibleRole.LIST_ITEM)).toBe(row);
        expect(row.measure(Gtk.Orientation.VERTICAL, -1)[0]).toBeGreaterThan(height);
        expect(row.measure(Gtk.Orientation.HORIZONTAL, -1)[0]).toBeGreaterThan(width);
        await rerender(drawSizedStringList(100, renderIndexedString));
        expect(await within(container).findByText("0:alpha")).toBeVisible();
    });

    it("shows rows whose content suspends under a boundary above the view once it resolves", async () => {
        const author = Promise.withResolvers<string>();

        const SignedString = ({ text }: { text: string }): ReactNode => (
            <GtkLabel>{`${use(author.promise)}: ${text}`}</GtkLabel>
        );

        await render(
            <Suspense fallback={<GtkLabel>Loading</GtkLabel>}>
                <GtkListView
                    model={<GtkNoSelection model={<GtkStringList strings={MUTABLE_STRINGS} />} />}
                    factory={
                        <ListItemFactory<Gtk.StringObject>
                            renderItem={({ item }) => <SignedString text={item.getString() ?? ""} />}
                        />
                    }
                />
            </Suspense>,
        );

        await act(() => {
            author.resolve("Ada");
        });

        expect(await screen.findByText("Ada: alpha")).toBeVisible();
        expect(screen.getByText("Ada: beta")).toBeVisible();
    });

    it("names and describes each row from its model object", async () => {
        let list: Gtk.StringList | null = null;

        await render(
            <NativeStringList
                strings={MUTABLE_STRINGS}
                renderItem={renderIndexedString}
                onList={(value) => {
                    list = value;
                }}
                rowProps={({ item, index }) => ({
                    accessibleLabel: `Word ${item.getString()}`,
                    accessibleDescription: `Position ${String(index)}`,
                })}
            />,
        );

        const row = screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Word alpha" });
        expect(row).toHaveAccessibleDescription("Position 0");

        await act(() => {
            list?.splice(0, 1, ["gamma"]);
        });

        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Word gamma" })).toHaveAccessibleDescription(
            "Position 0",
        );

        expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Word alpha" })).toBeNull();
    });

    it("types each item with its item class", async () => {
        await render(
            <GtkListView
                model={<GtkNoSelection model={<GtkStringList strings={MUTABLE_STRINGS} />} />}
                factory={
                    <ListItemFactory
                        itemClass={Gtk.StringObject}
                        renderItem={({ item }) => {
                            expectTypeOf(item).toEqualTypeOf<Gtk.StringObject>();

                            return <GtkLabel label={item.getString()} />;
                        }}
                        rowProps={({ item }) => {
                            expectTypeOf(item).toEqualTypeOf<Gtk.StringObject>();

                            return { accessibleLabel: `Word ${item.getString()}` };
                        }}
                    />
                }
            />,
        );

        expect(await screen.findByText("beta")).toBeVisible();
        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Word alpha" })).toBeVisible();
    });

    it("checks the tree row it returns over a tree model against the item class", async () => {
        const drawTree = (factory: ReactElement): ReactNode => (
            <GtkListView
                model={
                    <GtkNoSelection
                        model={Gtk.TreeListModel.new(Gtk.StringList.new(SINGLE_STRING), false, false, () => null)}
                    />
                }
                factory={factory}
            />
        );

        const { rerender } = await render(
            drawTree(
                <ListItemFactory
                    itemClass={Gtk.TreeListRow}
                    renderItem={({ item }) => <GtkLabel label={`Depth ${String(item.getDepth())}`} />}
                />,
            ),
        );

        expect(await screen.findByText("Depth 0")).toBeVisible();

        await expect(
            rerender(drawTree(<ListItemFactory itemClass={Gtk.StringObject} renderItem={() => null} />)),
        ).rejects.toThrow(TypeError);
    });

    it("propagates renderer errors without reporting its rendered cells as missing", async () => {
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        await expect(
            render(
                <NativeStringList
                    strings={SINGLE_STRING}
                    renderItem={() => {
                        throw new Error("Render failed");
                    }}
                />,
            ),
        ).rejects.toThrow();

        expect(stderr.mock.calls.filter(([line]) => String(line).includes("useItemFactory"))).toHaveLength(0);
    });
});

describe("a ListItemFactory in an application window", () => {
    it("renders the item its drop-down shows", async () => {
        await render(
            <AdwApplication>
                <AdwApplicationWindow title="Strings">
                    <GtkDropDown
                        model={<GtkStringList strings={["First", "Second"]} />}
                        factory={
                            <ListItemFactory<Gtk.StringObject>
                                renderItem={({ item }) => <GtkLabel label={item.getString() ?? ""} />}
                            />
                        }
                    />
                </AdwApplicationWindow>
            </AdwApplication>,
            { container: rootElement },
        );

        const button = await screen.findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON);
        expect(await within(button).findByText("First")).toBeVisible();
    });
});
