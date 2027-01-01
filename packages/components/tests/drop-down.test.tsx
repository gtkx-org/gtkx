import type { ComboRowProps, DropDownProps, ListItem } from "@gtkx/components";
import type { ReactNode, RefObject } from "react";
import { ComboRow, DropDown } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow, AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { GtkBox, GtkDropDown, GtkLabel, GtkStringList } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { Activity, createRef } from "react";
import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";
import { valueItems } from "./helpers/list-fixtures.js";
import { MountedText } from "./helpers/mounted-text.js";
import { expectTextPresent } from "./helpers/text-presence.js";

type IdItem = { id: string; value: string };
type TagUse = { tag: string; count: number };
type Scheme = "light" | "dark";

type RemovalCase = {
    selectedId?: string | undefined;
    initialPosition: number;
    removedId: string;
};

const SCHEMES: ListItem<string, Scheme>[] = [
    { id: "light", value: "Light" },
    { id: "dark", value: "Dark" },
];

const SECTIONS = [
    { id: "letters", value: "Letters", data: [{ id: "a", value: "Alpha" }] },
    { id: "numbers", value: "Numbers", data: [{ id: "1", value: "One" }] },
];

const TAG_USES: ListItem<TagUse>[] = [
    { id: "gtk", value: { tag: "GTK", count: 3 } },
    { id: "react", value: { tag: "React", count: 5 } },
];

const abcItems = (): IdItem[] => [
    { id: "a", value: "First" },
    { id: "b", value: "Second" },
    { id: "c", value: "Third" },
];

const openDropDownList = async (): Promise<void> => {
    await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.COMBO_BOX));
};

const expectOptionSelected = async (dropDown: Gtk.DropDown, index: number, text: string): Promise<void> => {
    await userEvent.selectOptions(dropDown, index);

    await waitFor(() => {
        expect(dropDown).toHaveDisplayValue(text);
    });
};

const idAtSelected = (dropDown: Gtk.DropDown | null, items: IdItem[]): string | undefined =>
    items[dropDown?.getSelected() ?? -1]?.id;

const drawSections = (hasHeaders: boolean): ReactNode =>
    hasHeaders ? (
        <DropDown
            renderHeader={({ section: value }: { section: string }) => <GtkLabel>{value}</GtkLabel>}
            sections={SECTIONS}
        />
    ) : (
        <DropDown sections={SECTIONS} />
    );

const expectRemovalReported = async (options: RemovalCase): Promise<void> => {
    const ref = createRef<Gtk.DropDown>();
    const selectionChanges: (string | null)[] = [];

    const onSelectionChanged = (id: string | null): void => {
        selectionChanges.push(id);
    };

    const remaining = abcItems().filter((item) => item.id !== options.removedId);

    const draw = (items: IdItem[]): ReactNode => (
        <DropDown ref={ref} selectedId={options.selectedId} onSelectionChanged={onSelectionChanged} items={items} />
    );

    const { rerender } = await render(draw(abcItems()));

    await waitFor(() => {
        expect(ref.current).toHaveObjectProperty("selected", options.initialPosition);
    });

    expect(selectionChanges).toEqual([]);
    await rerender(draw(remaining));

    await waitFor(() => {
        expect(selectionChanges).toHaveLength(1);
    });

    expect(selectionChanges).toEqual([idAtSelected(ref.current, remaining)]);
};

const dropDownRef = (): RefObject<Gtk.DropDown> => {
    const ref = createRef<Gtk.DropDown>();

    return ref as RefObject<Gtk.DropDown>;
};

const renderValue = (element: ReactNode) => render(<AdwPreferencesGroup>{element}</AdwPreferencesGroup>);

describe("DropDown", () => {
    it("renders its items and follows additions and removals", async () => {
        const ref = dropDownRef();
        const draw = (values: string[]): ReactNode => <DropDown ref={ref} items={valueItems(values)} />;
        const { rerender } = await render(draw(["First", "Second"]));

        await waitFor(() => {
            expect(ref.current).toHaveDisplayValue("First");
        });

        await expectOptionSelected(ref.current, 1, "Second");
        await rerender(draw(["First", "Second", "Third"]));
        await expectOptionSelected(ref.current, 2, "Third");
        await rerender(draw(["First"]));

        await waitFor(() => {
            expect(screen.queryAllByText("Second")).toHaveLength(0);
            expect(screen.queryAllByText("Third")).toHaveLength(0);
        });
    });

    it("mounts in a hidden Activity without reporting its rendered cells as missing", async () => {
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        const draw = (mode: "hidden" | "visible"): ReactNode => (
            <AdwPreferencesGroup>
                <Activity mode={mode}>
                    <DropDown items={abcItems()} selectedId="b" />
                </Activity>
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw("hidden"));
        expect(stderr.mock.calls.filter(([line]) => String(line).includes("useItemFactory"))).toHaveLength(0);
        await rerender(draw("visible"));
        expect(await screen.findByRole(Gtk.AccessibleRole.COMBO_BOX)).toHaveDisplayValue("Second");
    });

    it("selects the item selectedId matches and reports what the user picks", async () => {
        const ref = dropDownRef();
        let selectedId: string | null | undefined;

        const onSelectionChanged = (id: string | null): void => {
            selectedId = id;
        };

        await render(
            <DropDown
                ref={ref}
                selectedId="2"
                onSelectionChanged={onSelectionChanged}
                items={valueItems(["Option 1", "Option 2", "Option 3"])}
            />,
        );

        await waitFor(() => {
            expect(ref.current).toHaveObjectProperty("selected", 1);
        });

        await userEvent.selectOptions(ref.current, 2);

        await waitFor(() => {
            expect(selectedId).toBe("3");
        });
    });
});

describe("DropDown item ids", () => {
    it("reports the selection in the id type of its items", async () => {
        const ref = dropDownRef();
        const selectionChanges: (Scheme | null)[] = [];

        await render(
            <DropDown
                ref={ref}
                items={SCHEMES}
                selectedId="light"
                onSelectionChanged={(id) => {
                    expectTypeOf(id).toEqualTypeOf<Scheme | null>();
                    selectionChanges.push(id);
                }}
            />,
        );

        await userEvent.selectOptions(ref.current, 1);

        await waitFor(() => {
            expect(selectionChanges).toEqual(["dark"]);
        });
    });

    it("types ids as strings unless the items narrow them", () => {
        expectTypeOf<DropDownProps<string>["selectedId"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<ComboRowProps<string, unknown, Scheme>["selectedId"]>().toEqualTypeOf<Scheme | undefined>();
    });

    it("takes no positional default selection beside the id-based one", () => {
        expectTypeOf<DropDownProps>().not.toHaveProperty("defaultSelected");
        expectTypeOf<ComboRowProps>().not.toHaveProperty("defaultSelected");
    });
});

describe("DropDown text", () => {
    it("starts the selected text where GtkDropDown does", async () => {
        const textOffset = (name: string): number | undefined =>
            within(screen.getByName(name)).getByText("First", { as: Gtk.Label }).getLayoutOffsets()[0];

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL} widthRequest={400} halign={Gtk.Align.START}>
                <GtkDropDown name="gtk" model={<GtkStringList strings={["First", "Second"]} />} />
                <DropDown name="gtkx" items={abcItems()} selectedId="a" />
            </GtkBox>,
        );

        expect(textOffset("gtkx")).toBe(textOffset("gtk"));
    });

    it("takes structured values with a renderItem or an itemText", () => {
        expectTypeOf<{ items: ListItem<TagUse>[] }>().not.toExtend<DropDownProps<TagUse>>();

        expectTypeOf<{
            items: ListItem<TagUse>[];
            itemText: (use: TagUse) => string;
        }>().toExtend<DropDownProps<TagUse>>();
    });
});

describe("DropDown controlled selection", () => {
    it("restores selectedId after the user selects another item", async () => {
        const ref = dropDownRef();
        const selectionChanges: (string | null)[] = [];

        const onSelectionChanged = (id: string | null): void => {
            selectionChanges.push(id);
        };

        await render(<DropDown ref={ref} selectedId="b" onSelectionChanged={onSelectionChanged} items={abcItems()} />);
        await userEvent.selectOptions(ref.current, 2);

        await waitFor(() => {
            expect(selectionChanges).toEqual(["c"]);
            expect(ref.current).toHaveObjectProperty("selected", 1);
        });
    });

    it("reports the new effective id when the selected item is removed", async () => {
        await expectRemovalReported({ initialPosition: 0, removedId: "a" });
        await expectRemovalReported({ selectedId: "b", initialPosition: 1, removedId: "b" });
    });

    it("reports null when the model becomes empty", async () => {
        const ref = dropDownRef();
        const selectionChanges: (string | null)[] = [];

        const onSelectionChanged = (id: string | null): void => {
            selectionChanges.push(id);
        };

        const draw = (items: IdItem[]): ReactNode => (
            <DropDown ref={ref} selectedId="a" onSelectionChanged={onSelectionChanged} items={items} />
        );

        const { rerender } = await render(draw(abcItems().slice(0, 1)));
        await rerender(draw([]));

        await waitFor(() => {
            expect(ref.current).toHaveObjectProperty("selected", Gtk.INVALID_LIST_POSITION);
            expect(selectionChanges).toEqual([null]);
        });
    });

    it("calls no handler when a controlled apply selects the requested id", async () => {
        const ref = dropDownRef();
        const selectionChanges: (string | null)[] = [];

        const onSelectionChanged = (id: string | null): void => {
            selectionChanges.push(id);
        };

        const draw = (selectedId: string): ReactNode => (
            <DropDown ref={ref} selectedId={selectedId} onSelectionChanged={onSelectionChanged} items={abcItems()} />
        );

        const { rerender } = await render(draw("a"));

        await waitFor(() => {
            expect(ref.current).toHaveObjectProperty("selected", 0);
        });

        await rerender(draw("c"));

        await waitFor(() => {
            expect(ref.current).toHaveObjectProperty("selected", 2);
        });

        expect(selectionChanges).toEqual([]);
    });
});

describe("DropDown sections", () => {
    it("renders section headers only when renderHeader is given", async () => {
        const { rerender } = await render(drawSections(true));
        await openDropDownList();
        await expectTextPresent("Letters");
        await expectTextPresent("Alpha");
        await rerender(drawSections(false));
        await openDropDownList();
        await screen.findAllByText("Alpha");
        expect(screen.queryAllByText("Letters")).toHaveLength(0);
    });
});

const COLOR_SECTIONS = ["Basic", "RGB", "HSV"].map((title) => ({
    id: title,
    value: title,
    data: Array.from({ length: 4 }, (_, index) => ({
        id: `${title}-${String(index)}`,
        value: `${title} ${String(index)}`,
    })),
}));

describe.each([DropDown, ComboRow])("closed dropdown popup", (Component) => {
    const mounted: Set<string> = new Set();
    const renderRow = ({ item }: { item: string }): ReactNode => <MountedText text={item} mounted={mounted} />;

    const renderHeader = ({ section }: { section: string }): ReactNode => (
        <MountedText text={section} mounted={mounted} />
    );

    it.each([
        [
            "renderItem",
            ["First"],
            ["First", "Second", "Third"],
            <Component items={abcItems()} selectedId="a" renderItem={renderRow} />,
        ],
        [
            "renderListItem",
            [],
            ["First", "Second", "Third"],
            <Component items={abcItems()} selectedId="a" renderListItem={renderRow} />,
        ],
        ["renderHeader", [], ["Letters", "Numbers"], <Component sections={SECTIONS} renderHeader={renderHeader} />],
    ])("mounts the rows of %s when it first opens", async (_prop, closed, opened, element) => {
        mounted.clear();
        await renderValue(element);
        expect([...mounted]).toEqual(closed);
        await openDropDownList();
        expect([...mounted].toSorted()).toEqual(opened);
        await userEvent.keyboard("{Escape}");
        expect([...mounted].toSorted()).toEqual(opened);
    });
});

describe.each([DropDown, ComboRow])("sectioned dropdown popup", (Component) => {
    const renderHeader = ({ section }: { section: string }): ReactNode => <GtkLabel>{`Header ${section}`}</GtkLabel>;
    const sectioned = <Component sections={COLOR_SECTIONS} renderHeader={renderHeader} />;

    it.each([
        ["mounts with sections", sectioned],
        ["has sections that replace its items", <Component items={COLOR_SECTIONS.flatMap(({ data }) => data)} />],
        ["gets renderHeader after its sections", <Component sections={COLOR_SECTIONS} />],
    ])("opens at the first section header when it %s", async (_name, initial) => {
        const draw = (dropDown: ReactNode): ReactNode => <AdwPreferencesGroup>{dropDown}</AdwPreferencesGroup>;
        const { rerender } = await render(draw(initial));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
        await userEvent.keyboard("{Escape}");
        await rerender(draw(sectioned));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
        const label = await screen.findByText("Header Basic");
        const list = label.getAncestor(Gtk.ListView.prototype.__type__);

        if (!(list instanceof Gtk.ListView)) {
            throw new TypeError("Expected the popup to list the items");
        }

        await waitFor(() => {
            expect(list.getVadjustment()?.getUpper()).toBeGreaterThan(0);
        });

        expect(list.getVadjustment()?.getValue()).toBe(0);
    });
});

describe.each([DropDown, ComboRow])("a sectioned dropdown whose items arrive after its selectedId", (Component) => {
    it("selects the item selectedId matches and reports nothing", async () => {
        const selectionChanges: (string | null)[] = [];

        const draw = (data: IdItem[]): ReactNode => (
            <AdwPreferencesGroup>
                <Component
                    sections={[{ id: "group", value: "Group", data }]}
                    selectedId="b"
                    onSelectionChanged={(id: string | null) => selectionChanges.push(id)}
                />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw([]));
        await rerender(draw(abcItems()));

        await waitFor(() => {
            expect(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX)).toHaveDisplayValue("Second");
        });

        expect(selectionChanges).toEqual([]);
    });
});

describe.each([DropDown, ComboRow])("dropdown value rendering", (Component) => {
    it.each([
        ["text", "text"],
        [0, "0"],
        [false, "false"],
        [42n, "42"],
        [Symbol("choice"), "Symbol(choice)"],
    ])("displays primitive %s as text", async (value, text) => {
        await renderValue(<Component items={[{ id: "choice", value }]} />);
        expect(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX)).toHaveDisplayValue(text);
    });

    it("marks the selected primitive in the popup with a checkmark", async () => {
        const checkmarkOpacity = async (text: string): Promise<number | undefined> => {
            const labels = await screen.findAllByText(text);
            const marks = labels.map((label) => label.getNextSibling()).filter((mark) => mark instanceof Gtk.Image);
            expect(marks.map((mark) => mark.getIconName())).toEqual(["object-select-symbolic"]);

            return marks[0]?.getOpacity();
        };

        await renderValue(<Component items={valueItems(["First", "Second"])} selectedId="2" />);
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        await userEvent.click(combo);
        expect(await checkmarkOpacity("First")).toBe(0);
        expect(await checkmarkOpacity("Second")).toBe(1);
    });

    it("checks the selected item in a filtered popup", async () => {
        await render(
            <AdwPreferencesGroup halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER}>
                <Component
                    items={valueItems(["Every Day", "Specific Days", "As Needed"])}
                    selectedId="1"
                    enableSearch
                />
            </AdwPreferencesGroup>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
        await userEvent.type(await screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX), "Sp");

        await waitFor(() => {
            expect(screen.queryByText("As Needed")).toBeNull();
        });

        const mark = (await screen.findByText("Specific Days")).getNextSibling();
        expect(mark).toBeInstanceOf(Gtk.Image);
        expect(mark?.getOpacity()).toBe(0);
    });

    it("gives popup renderers the unfiltered index", async () => {
        await render(
            <AdwPreferencesGroup halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER}>
                <Component
                    items={valueItems(["Every Day", "Specific Days", "As Needed"])}
                    renderListItem={({ item, index }) => <GtkLabel>{`${item} at ${String(index)}`}</GtkLabel>}
                    enableSearch
                />
            </AdwPreferencesGroup>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
        await userEvent.type(await screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX), "As");

        await waitFor(() => {
            expect(screen.queryByText("Every Day at 0")).toBeNull();
        });

        expect(screen.getByText(/^As Needed at/)).toHaveTextContent("As Needed at 2");
    });

    it("updates the unfiltered index when hidden items are inserted before a match", async () => {
        const renderListItem = ({ item, index }: { item: string; index: number }): ReactNode => (
            <GtkLabel>{`${item} at ${String(index)}`}</GtkLabel>
        );

        const everyDay = { id: "every", value: "Every Day" };
        const specificDays = { id: "specific", value: "Specific Days" };
        const asNeeded = { id: "needed", value: "As Needed" };

        const draw = (items: IdItem[]): ReactNode => (
            <AdwPreferencesGroup halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER}>
                <Component items={items} renderListItem={renderListItem} enableSearch />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw([everyDay, specificDays, asNeeded]));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
        await userEvent.type(await screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX), "As");

        await waitFor(() => {
            expect(screen.queryByText("Every Day at 0")).toBeNull();
        });

        await rerender(draw([everyDay, { id: "zulu", value: "Zulu" }, specificDays, asNeeded]));

        await waitFor(() => {
            expect(screen.getByText(/^As Needed at/)).toHaveTextContent("As Needed at 3");
        });
    });

    it("renders again only the popup rows that a change of its items moves", async () => {
        const rendered: string[] = [];

        const renderListItem = ({ item, index }: { item: string; index: number }): ReactNode => {
            rendered.push(`${item} at ${String(index)}`);

            return <GtkLabel>{item}</GtkLabel>;
        };

        const draw = (items: IdItem[]): ReactNode => (
            <AdwPreferencesGroup>
                <Component items={items} selectedId="a" renderListItem={renderListItem} />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw(abcItems()));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
        await screen.findByText("Third");
        rendered.length = 0;
        await rerender(draw(abcItems()));
        expect(rendered).toEqual([]);
        await rerender(draw(abcItems().filter(({ id }) => id !== "b")));
        expect(rendered).toEqual(["Third at 1"]);
    });

    it.each([null, undefined, ""])("leaves an empty display for %s", async (value) => {
        await renderValue(<Component items={[{ id: "choice", value }]} />);
        expect(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX)).toHaveDisplayValue("");
    });

    it("uses custom renderers for structured values and popup rows", async () => {
        await renderValue(
            <Component
                items={[
                    { id: "choice", value: { label: "Choice" } },
                    { id: "other", value: { label: "Other" } },
                ]}
                renderItem={({ item }) => <GtkLabel>{`Selected: ${item.label}`}</GtkLabel>}
                renderListItem={({ item }) => <GtkLabel>{`Option: ${item.label}`}</GtkLabel>}
            />,
        );

        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(combo).toHaveDisplayValue("Selected: Choice");
        await userEvent.click(combo);
        expect(await screen.findByText("Option: Choice")).toBeVisible();
    });

    it("renders the selected item with renderItem after its text changes in place", async () => {
        const draw = (first: string): ReactNode => (
            <AdwPreferencesGroup>
                <Component
                    items={[{ id: "a", value: first }, ...abcItems().slice(1)]}
                    renderItem={({ item }) => <GtkLabel>{`Item ${item}`}</GtkLabel>}
                    selectedId="a"
                />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw("First"));
        await rerender(draw("Renamed"));
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(combo).toHaveDisplayValue("Item Renamed");
        await userEvent.click(combo);
        expect(await screen.findByText("Item Second")).toBeVisible();
    });

    it("announces the text of the selected item after it changes in place", async () => {
        const draw = (first: string): ReactNode => (
            <AdwPreferencesGroup>
                <Component items={[{ id: "a", value: first }, ...abcItems().slice(1)]} selectedId="a" />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw("First"));
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(combo).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_TEXT, "First");
        await rerender(draw("Renamed"));
        expect(combo).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_TEXT, "Renamed");
    });

    it("announces the item that takes the place of a removed selected item", async () => {
        const draw = (items: IdItem[]): ReactNode => (
            <AdwPreferencesGroup>
                <Component items={items} />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw(abcItems()));
        await rerender(draw(abcItems().slice(1)));
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(combo).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_TEXT, "Second");
    });

    it("announces the text of its expression after the expression changes", async () => {
        const draw = (text: string): ReactNode => (
            <AdwPreferencesGroup>
                <Component expression={Gtk.ConstantExpression.newForValue(text)} items={abcItems()} />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw("one"));
        await rerender(draw("two"));
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(combo).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_TEXT, "two");
    });

    it("announces its accessibleValueText instead of the selected item", async () => {
        const draw = (first: string): ReactNode => (
            <AdwPreferencesGroup>
                <Component
                    accessibleValueText="Any order"
                    items={[{ id: "a", value: first }, ...abcItems().slice(1)]}
                />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw("First"));
        await rerender(draw("Renamed"));
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(combo).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_TEXT, "Any order");
        await userEvent.selectOptions(combo, 1);
        expect(combo).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_TEXT, "Any order");
    });

    it("keeps its renderers when its expression changes", async () => {
        const draw = (expression: Gtk.Expression): ReactNode => (
            <AdwPreferencesGroup>
                <Component
                    expression={expression}
                    items={abcItems()}
                    renderItem={({ item }) => <GtkLabel>{`Selected: ${item}`}</GtkLabel>}
                    renderListItem={({ item }) => <GtkLabel>{`Option: ${item}`}</GtkLabel>}
                    selectedId="a"
                />
            </AdwPreferencesGroup>
        );

        const { rerender } = await render(draw(Gtk.ConstantExpression.newForValue("one")));
        await rerender(draw(Gtk.ConstantExpression.newForValue("two")));
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(combo).toHaveDisplayValue("Selected: First");
        await userEvent.click(combo);
        expect(await screen.findByText("Option: Second")).toBeVisible();
    });

    it("searches the itemText of structured values", async () => {
        await render(
            <AdwPreferencesGroup halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER}>
                <Component
                    enableSearch
                    items={TAG_USES}
                    itemText={(use) => use.tag}
                    renderItem={({ item }) => <GtkLabel>{`${item.tag} (${String(item.count)})`}</GtkLabel>}
                    selectedId="gtk"
                />
            </AdwPreferencesGroup>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX));
        await screen.findByText("React (5)");
        await userEvent.type(await screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX), "Re");

        await waitFor(() => {
            expect(screen.getAllByText(/^GTK/)).toHaveLength(1);
        });

        expect(screen.getByText("React (5)")).toBeVisible();
    });

    it("moves from the search to its first match when the selected item is far down", async () => {
        const names = Array.from({ length: 80 }, (_, index) => `${index % 2 === 0 ? "Mono" : "Sans"} ${String(index)}`);
        const items = names.map((name) => ({ id: name, value: name }));
        await renderValue(<Component items={items} enableSearch selectedId="Sans 79" />);
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        await userEvent.click(combo);
        await userEvent.type(await screen.findByRole(Gtk.AccessibleRole.SEARCH_BOX), "Sans");

        await waitFor(() => {
            expect(screen.queryAllByText(/^Mono/)).toEqual([]);
        });

        await userEvent.keyboard("{ArrowDown}");
        expect(combo.getRoot()?.getFocus()).toHaveTextContent("Sans 1");
    });

    it("displays the itemText of structured values without renderItem", async () => {
        await renderValue(<Component items={TAG_USES} itemText={(use) => use.tag} selectedId="react" />);
        const combo = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        expect(combo).toHaveDisplayValue("React");
        await userEvent.click(combo);
        expect(await screen.findByText("GTK")).toBeVisible();
    });

    it("propagates renderer errors", async () => {
        await expect(
            renderValue(
                <Component
                    items={[{ id: "choice", value: { label: "Choice" } }]}
                    renderItem={() => {
                        throw new Error("Render failed");
                    }}
                />,
            ),
        ).rejects.toThrow();
    });
});

describe("a DropDown in an application window", () => {
    it("keeps showing the selected item in its button while its popup is open", async () => {
        await render(
            <AdwApplication>
                <AdwApplicationWindow title="Sources">
                    <DropDown items={abcItems()} selectedId="b" />
                </AdwApplicationWindow>
            </AdwApplication>,
            { container: rootElement },
        );

        await openDropDownList();
        const button = await screen.findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON);
        expect(await within(button).findByText("Second")).toBeVisible();
    });
});
