import {
    ColumnView,
    GridView,
    type ItemFactoryRenderArgs,
    type ListItem,
    ListView,
    useItemFactory,
    useListModel,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListView, GtkNoSelection, GtkScrolledWindow, GtkSingleSelection } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { createRef, type ReactNode, useLayoutEffect, useRef } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";

type Person = ListItem<string>;
type SortableView = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;
type ViewProps = { people: Person[]; onView?: ((view: SortableView | null) => void) | undefined };
type View = (props: ViewProps) => ReactNode;

const flatViews: [string, View][] = [
    ["ListView", ({ people, onView }) => <ListView ref={onView} items={people} renderItem={renderName} />],
    ["GridView", ({ people, onView }) => <GridView ref={onView} items={people} renderItem={renderName} />],
    ["ColumnView", ({ people, onView }) => <ColumnView ref={onView} items={people} columns={columns} />],
];

const sectionedViews: [string, View][] = [
    [
        "ListView",
        ({ people }) => (
            <ListView<string, string>
                sections={[{ id: "people", value: "People", data: people }]}
                renderHeader={renderSection}
                renderItem={renderName}
            />
        ),
    ],
    [
        "ColumnView",
        ({ people }) => (
            <ColumnView<string, string>
                sections={[{ id: "people", value: "People", data: people }]}
                renderHeader={renderSection}
                columns={columns}
            />
        ),
    ],
];

const peopleUpTo = (count: number): Person[] => {
    let seed = 12345;

    const nextLetter = (): string => {
        seed = (seed * 1103515245 + 12345) % 2147483648;

        return String.fromCharCode(97 + (seed % 26));
    };

    return Array.from({ length: count }, (_, index) => ({
        id: String(index),
        value: Array.from({ length: 12 }, nextLetter).join(""),
    }));
};

const byName = (a: Person, b: Person): number => (a.value < b.value ? -1 : 1);
const renderName = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} />;
const renderSection = ({ section }: { section: string }): ReactNode => <GtkLabel label={section} />;

const columns = [{ id: "name", title: "Name", renderCell: renderName }];

const getKey = (person: Person): string => person.id;
const renderPerson = ({ item }: ItemFactoryRenderArgs<Person>): ReactNode => <GtkLabel label={item.value} />;

const HookList = ({ people, isSelectable }: { people: Person[]; isSelectable: boolean }): ReactNode => {
    const model = useListModel(people, { key: getKey });
    const [factory, cells] = useItemFactory(renderPerson);

    return (
        <>
            <GtkListView
                model={isSelectable ? <GtkSingleSelection model={model} /> : <GtkNoSelection model={model} />}
                factory={factory}
            />
            {cells}
        </>
    );
};

const focusFirstRow = (view: SortableView): void => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(0, null, Gtk.ListScrollFlags.FOCUS, null);
    } else {
        view.scrollTo(0, Gtk.ListScrollFlags.FOCUS, null);
    }
};

const FocusedOnOpen = ({ View, people }: { View: View; people: Person[] }): ReactNode => {
    const view = useRef<SortableView | null>(null);

    useLayoutEffect(() => {
        if (view.current !== null) {
            focusFirstRow(view.current);
        }
    }, []);

    return (
        <View
            people={people}
            onView={(mounted) => {
                view.current = mounted;
            }}
        />
    );
};

const findLabels = (window: Gtk.ScrolledWindow, texts: ReadonlySet<string>): Gtk.Label[] => {
    const labels: Gtk.Label[] = [];

    const visit = (widget: Gtk.Widget): void => {
        if (widget instanceof Gtk.Label && texts.has(widget.getLabel())) {
            labels.push(widget);
        }

        for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
            visit(child);
        }
    };

    visit(window);

    return labels;
};

const findOffset = (window: Gtk.ScrolledWindow, labels: Gtk.Label[], text: string | undefined): number | null => {
    const label = labels.find((candidate) => candidate.getLabel() === text);

    return label === undefined ? null : label.computeBounds(window)[1].origin.y;
};

const focusedText = (window: Gtk.ScrolledWindow): string | null => {
    const root = window.getRoot();
    let widget = root instanceof Gtk.Window ? root.getFocus() : null;

    while (widget !== null && !(widget instanceof Gtk.Label)) {
        widget = widget.getFirstChild();
    }

    return widget instanceof Gtk.Label ? widget.getLabel() : null;
};

const resort = async (count: number, content: (people: Person[]) => ReactNode) => {
    const people = peopleUpTo(count);
    const names = new Set(people.map((person) => person.value));
    const first = people[0]?.value;
    const ref = createRef<Gtk.ScrolledWindow>();

    const draw = (shown: Person[]): ReactNode => (
        <GtkScrolledWindow ref={ref} minContentHeight={200} maxContentHeight={200} minContentWidth={200}>
            {content(shown)}
        </GtkScrolledWindow>
    );

    const { rerender } = await render(draw(people));
    const window = ref.current;

    if (window === null) {
        throw new Error("Expected the scrolled window to be mounted");
    }

    await frames(window, 3);
    const offset = findOffset(window, findLabels(window, names), first);
    await rerender(draw(people.toSorted(byName)));
    await frames(window, 3);
    const mapped = findLabels(window, names).filter((label) => label.getMapped());

    return { first, offset, window, mapped, sortedOffset: findOffset(window, mapped, first) };
};

describe("re-sorting a long list", () => {
    describe("rendered with useListModel and useItemFactory", () => {
        it.each([300, 1000])("keeps the top row of %i rows at the top", async (count) => {
            const { offset, window, mapped, sortedOffset } = await resort(count, (people) => (
                <HookList people={people} isSelectable={false} />
            ));

            expect(offset).not.toBeNull();
            expect(window.getVadjustment().getValue()).toBeGreaterThan(0);
            expect(mapped.length).toBeGreaterThan(0);
            expect(sortedOffset).toBe(offset);
        });

        it.each([300, 1000])("keeps the selected and focused row of %i rows at the top", async (count) => {
            const { first, offset, window, mapped, sortedOffset } = await resort(count, (people) => (
                <HookList people={people} isSelectable />
            ));

            const view = window.getChild();
            const selection = view instanceof Gtk.ListView ? view.getModel() : null;
            const sorted = peopleUpTo(count).toSorted(byName);
            expect(offset).not.toBeNull();
            expect(window.getVadjustment().getValue()).toBeGreaterThan(0);
            expect(mapped.length).toBeGreaterThan(0);
            expect(sortedOffset).toBe(offset);
            expect(focusedText(window)).toBe(first);

            expect(selection instanceof Gtk.SingleSelection ? selection.getSelected() : null).toBe(
                sorted.findIndex((person) => person.value === first),
            );
        });
    });

    describe.each(flatViews)("%s that focuses its first row as it opens", (_name, View) => {
        it.each([300, 1000])("keeps that row of %i rows at the top, with focus", async (count) => {
            const { first, offset, window, mapped, sortedOffset } = await resort(count, (people) => (
                <FocusedOnOpen View={View} people={people} />
            ));

            expect(offset).not.toBeNull();
            expect(window.getVadjustment().getValue()).toBeGreaterThan(0);
            expect(mapped.length).toBeGreaterThan(0);
            expect(sortedOffset).toBe(offset);
            expect(focusedText(window)).toBe(first);
        });
    });

    describe.each(sectionedViews)("%s with a section", (_name, View) => {
        it.each([300, 1000])("keeps the top row of %i rows at the top", async (count) => {
            const { offset, window, mapped, sortedOffset } = await resort(count, (people) => <View people={people} />);
            expect(offset).not.toBeNull();
            expect(window.getVadjustment().getValue()).toBeGreaterThan(0);
            expect(mapped.length).toBeGreaterThan(0);
            expect(sortedOffset).toBe(offset);
        });
    });
});
