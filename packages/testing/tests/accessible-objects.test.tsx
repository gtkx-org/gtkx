import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    type GtkDrawingAreaProps,
    GtkDropTarget,
    GtkEventControllerMotion,
    GtkEventControllerScroll,
    GtkGestureClick,
    GtkGestureDrag,
    GtkGestureLongPress,
    GtkGestureZoom,
    GtkLabel,
    type GtkLabelProps,
    GtkStack,
    GtkStackPage,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render, screen, userEvent } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

const asAccessible = (object: GObject.Object): Gtk.Accessible => object as Gtk.Accessible;

class PointBase extends GObject.Object implements Gtk.AccessibleImpl {
    owner: Gtk.Widget | null = null;
    parent: Gtk.Accessible | null = null;
    child: Gtk.Accessible | null = null;
    next: Gtk.Accessible | null = null;
    bounds: { x: number; y: number; width: number; height: number } | null = { x: 10, y: 10, width: 20, height: 20 };
    context: Gtk.ATContext | null = null;

    get accessibleRole(): Gtk.AccessibleRole {
        return Gtk.AccessibleRole.LIST_ITEM;
    }

    set accessibleRole(_role: Gtk.AccessibleRole) {}

    vfuncGetAtContext(): Gtk.ATContext | null {
        if (this.context === null && this.owner !== null) {
            this.context = Gtk.ATContext.create(
                Gtk.AccessibleRole.LIST_ITEM,
                asAccessible(this),
                this.owner.getDisplay(),
            );
        }

        return this.context;
    }

    vfuncGetPlatformState(): boolean {
        return false;
    }

    vfuncGetAccessibleParent(): Gtk.Accessible | null {
        return this.parent ?? this.owner;
    }

    vfuncGetFirstAccessibleChild(): Gtk.Accessible | null {
        return this.child;
    }

    vfuncGetNextAccessibleSibling(): Gtk.Accessible | null {
        return this.next;
    }

    vfuncGetBounds(): [boolean, number, number, number, number] {
        const { x, y, width, height } = this.bounds ?? { x: 0, y: 0, width: 0, height: 0 };

        return [this.bounds !== null, x, y, width, height];
    }
}

const Point = registerClass(PointBase, { typeName: "TestingChartPoint", implements: [Gtk.Accessible] });

class ChartBase extends Gtk.DrawingArea {
    points: Gtk.Accessible[] = [];

    plot(labels: string[]): Gtk.Accessible[] {
        const points = labels.map(() => new Point());

        for (const [index, point] of points.entries()) {
            point.owner = this;
            point.next = points[index + 1] ?? null;
            point.bounds = { x: 10 + index * 30, y: 10, width: 20, height: 20 };
        }

        this.points = points.map(asAccessible);

        for (const [index, point] of this.points.entries()) {
            point.updateProperty([Gtk.AccessibleProperty.LABEL], [labels[index] ?? ""]);
        }

        return this.points;
    }

    override vfuncGetFirstAccessibleChild(): Gtk.Accessible | null {
        return this.points[0] ?? null;
    }
}

const Chart = registerClass(ChartBase, { typeName: "TestingChart" });
const ChartElement = createElementComponent<GtkDrawingAreaProps<InstanceType<typeof Chart>>>("TestingChart", Chart);

const renderChart = async (
    labels: string[],
    controllers?: GtkDrawingAreaProps["controllers"],
): Promise<Gtk.Accessible[]> => {
    await render(
        <ChartElement
            accessibleRole={Gtk.AccessibleRole.LIST}
            accessibleLabel="Visits"
            contentWidth={100}
            contentHeight={100}
            controllers={controllers}
        />,
    );

    return screen.getByRole(Gtk.AccessibleRole.LIST, { name: "Visits", as: Chart }).plot(labels);
};

describe("accessible objects that are not widgets", () => {
    it("are found by role and name when the as option admits them", async () => {
        const [monday, tuesday] = await renderChart(["Mon: 120", "Tue: 80"]);

        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Mon: 120", as: Gtk.Accessible })).toBe(monday);
        expect(screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM, { as: Point })).toEqual([monday, tuesday]);
        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Tue: 80", as: Point, suggest: true })).toBe(
            tuesday,
        );
    });

    it("stay out of queries for widgets", async () => {
        await renderChart(["Mon: 120"]);

        expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM)).toBeNull();
        expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { as: Gtk.Widget })).toBeNull();
    });

    it("are left out while hidden unless the query includes hidden ones", async () => {
        const [monday] = await renderChart(["Mon: 120"]);
        monday?.updateState([Gtk.AccessibleState.HIDDEN], [true]);

        expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { as: Gtk.Accessible })).toBeNull();
        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { as: Gtk.Accessible, hidden: true })).toBe(monday);
    });

    it("include the pages of a stack, named by their titles", async () => {
        const Pages = ({ shown }: { shown: string }) => (
            <GtkStack visibleChildName={shown}>
                <GtkStackPage name="first" title="First">
                    <GtkLabel label="First content" />
                </GtkStackPage>
                <GtkStackPage name="second" title="Second">
                    <GtkLabel label="Second content" />
                </GtkStackPage>
            </GtkStack>
        );
        const { rerender } = await render(<Pages shown="first" />);
        const first = screen.getByRole(Gtk.AccessibleRole.TAB_PANEL, { name: "First", as: Gtk.StackPage });

        expect(first.getChild()).toBe(screen.getByText("First content"));

        await rerender(<Pages shown="second" />);

        expect(
            screen.getAllByRole(Gtk.AccessibleRole.TAB_PANEL, { as: Gtk.StackPage }).map((page) => page.getTitle()),
        ).toEqual(["Second"]);
    });

    it("are reported as an element error when a query expects one of several", async () => {
        await renderChart(["Mon: 120", "Tue: 80"]);

        const query = () => screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { as: Gtk.Accessible });

        expect(query).toThrow();
        expect(query).not.toThrow(TypeError);
    });

    it("pass accessibility matchers", async () => {
        const [monday] = await renderChart(["Mon: 120"]);

        expect(monday).toHaveRole(Gtk.AccessibleRole.LIST_ITEM);
        expect(monday).toHaveAccessibleName("Mon: 120");
        expect(monday).toHaveAccessibleProperty(Gtk.AccessibleProperty.LABEL, "Mon: 120");
        expect(monday).not.toHaveAccessibleState(Gtk.AccessibleState.HIDDEN, true);
    });

    it("are rejected by matchers that read widget state", async () => {
        const [monday] = await renderChart(["Mon: 120"]);

        expect(() => {
            expect(monday).toBeVisible();
        }).toThrow(TypeError);
    });
});

const getPoint = (name: string): InstanceType<typeof Point> =>
    screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name, as: Point });

describe("pointer helpers on accessible objects that are not widgets", () => {
    it("click the middle of the object's bounds, or a point counted from their corner", async () => {
        const presses: [number, number, number][] = [];
        await renderChart(
            ["Mon: 120", "Tue: 80"],
            <GtkGestureClick onPressed={(nPress, x, y) => presses.push([nPress, x, y])} />,
        );
        const tuesday = getPoint("Tue: 80");

        await userEvent.click(tuesday);
        await userEvent.dblClick(tuesday, { x: 1, y: 2 });
        await userEvent.pointer(tuesday, "[MouseLeft]", { y: 5 });

        expect(presses).toEqual([
            [1, 50, 20],
            [1, 41, 12],
            [2, 41, 12],
            [1, 50, 15],
        ]);
    });

    it("hover, scroll, zoom and hold the pointer at the middle of the object's bounds", async () => {
        const events: [string, ...number[]][] = [];
        await renderChart(
            ["Mon: 120", "Tue: 80"],
            <>
                <GtkEventControllerMotion onMotion={(x, y) => events.push(["motion", x, y])} />
                <GtkEventControllerScroll
                    flags={Gtk.EventControllerScrollFlags.VERTICAL}
                    onScroll={(_dx, dy) => {
                        events.push(["scroll", dy]);

                        return true;
                    }}
                />
                <GtkGestureZoom
                    onScaleChanged={(scale, gesture) => {
                        events.push(["zoom", scale, ...gesture.getBoundingBoxCenter().slice(1).map(Number)]);
                    }}
                />
                <GtkGestureLongPress onPressed={(x, y) => events.push(["press", x, y])} />
            </>,
        );
        const tuesday = getPoint("Tue: 80");

        await userEvent.hover(tuesday);
        await userEvent.scroll(tuesday, { y: 1 });
        await userEvent.zoom(tuesday, 2);
        await userEvent.longPress(tuesday);

        expect(events).toEqual([
            ["motion", 50, 20],
            ["scroll", 1],
            ["zoom", 2, 50, 20],
            ["press", 50, 20],
        ]);
    });

    it("drag from the middle of the object's bounds, or from a point counted from their corner", async () => {
        const starts: [number, number][] = [];
        await renderChart(["Mon: 120", "Tue: 80"], <GtkGestureDrag onDragBegin={(x, y) => starts.push([x, y])} />);
        const tuesday = getPoint("Tue: 80");

        await userEvent.drag(tuesday, 20, 0);
        await userEvent.drag(tuesday, 20, 0, { startX: 0, startY: 0 });

        expect(starts).toEqual([
            [50, 20],
            [40, 10],
        ]);
    });

    it("drop content at the middle of the object's bounds", async () => {
        const drops: [unknown, number, number][] = [];
        await renderChart(
            ["Mon: 120", "Tue: 80"],
            <GtkDropTarget
                types={[GObject.TYPE_STRING]}
                actions={Gdk.DragAction.COPY}
                onDrop={(value, x, y) => {
                    drops.push([value.getString(), x, y]);

                    return true;
                }}
            />,
        );

        await userEvent.drop(getPoint("Tue: 80"), "note");

        expect(drops).toEqual([["note", expect.closeTo(50, 1), expect.closeTo(20, 1)]]);
    });

    it("count the bounds of an object inside another object from that object's corner", async () => {
        const presses: [number, number][] = [];
        await renderChart(["Series"], <GtkGestureClick onPressed={(_nPress, x, y) => presses.push([x, y])} />);
        const series = getPoint("Series");
        const inner = new Point();
        inner.owner = series.owner;
        inner.parent = asAccessible(series);
        inner.bounds = { x: 5, y: 5, width: 4, height: 6 };
        asAccessible(inner).updateProperty([Gtk.AccessibleProperty.LABEL], ["Mon: 120"]);
        series.child = asAccessible(inner);

        await userEvent.click(getPoint("Mon: 120"));

        expect(presses).toEqual([[17, 18]]);
    });

    it("click the page of a stack at the middle of its child", async () => {
        const onPressed = vi.fn();
        await render(
            <GtkStack>
                <GtkStackPage name="first" title="First">
                    <GtkLabel label="First content" controllers={<GtkGestureClick onPressed={onPressed} />} />
                </GtkStackPage>
            </GtkStack>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.TAB_PANEL, { name: "First", as: Gtk.Accessible }));

        expect(onPressed).toHaveBeenCalledOnce();
    });

    it("reject an object without bounds, and one no widget exposes", async () => {
        await renderChart(["Mon: 120"]);
        const monday = getPoint("Mon: 120");
        monday.bounds = null;

        await expect(userEvent.click(monday)).rejects.toThrow();
        await expect(userEvent.click(asAccessible(new Point()))).rejects.toThrow(TypeError);
    });
});

describe("the links of a label", () => {
    const Episode = ({ label, ...props }: GtkLabelProps & { label: string }) => {
        const [activated, setActivated] = useState<string[]>([]);

        return (
            <GtkBox orientation={Gtk.Orientation.VERTICAL} halign={Gtk.Align.START}>
                <GtkLabel
                    {...props}
                    useMarkup
                    label={label}
                    onActivateLink={(uri) => {
                        setActivated((uris) => [...uris, uri]);

                        return true;
                    }}
                />
                <GtkLabel name="activated" label={activated.join(" ")} />
            </GtkBox>
        );
    };

    const getLink = (name: string): Gtk.Accessible =>
        screen.getByRole(Gtk.AccessibleRole.LINK, { name, as: Gtk.Accessible });

    const CHAPTERS = 'Chapters: <a href="position:3">0:03</a> Main story, <a href="position:6">0:06</a> Listener mail';

    it("are named by their text", async () => {
        await render(<Episode label={CHAPTERS} />);

        const links = screen.getAllByRole(Gtk.AccessibleRole.LINK, { as: Gtk.Accessible });

        expect(links).toEqual([getLink("0:03"), getLink("0:06")]);
        expect(links[1]).toHaveAccessibleName("0:06");
    });

    it("are clicked by name", async () => {
        await render(<Episode label={CHAPTERS} />);

        await userEvent.click(getLink("0:06"));

        expect(screen.getByName("activated")).toHaveTextContent("position:6");
    });

    it.each([
        [
            "after text of several bytes",
            'Épisode été — <a href="a:1">naïve café</a> et <a href="a:2">élève</a>',
            "élève",
        ],
        ["in right-to-left text", 'פרק <a href="a:1">ראשון</a> ואז <a href="a:2">שני</a> וסוף', "שני"],
        [
            "with nested markup",
            'Go to <a href="a:1">one</a>, <a href="a:2">the <b>second</b> one</a>',
            "the second one",
        ],
    ])("are clicked by name %s", async (_case, label, name) => {
        await render(<Episode label={label} />);

        await userEvent.click(getLink(name));

        expect(screen.getByName("activated")).toHaveTextContent("a:2");
    });

    it("are clicked in a label that wraps, inside a link that wraps too", async () => {
        await render(
            <Episode
                label={
                    'Read <a href="a:1">the first chapter</a> and then ' +
                    '<a href="a:2">the second chapter of this book</a> before the last'
                }
                wrap
                maxWidthChars={14}
            />,
        );

        await userEvent.click(getLink("the second chapter of this book"));
        await userEvent.click(getLink("the first chapter"));

        expect(screen.getByName("activated")).toHaveTextContent("a:2 a:1");
    });

    it("are refused once their label no longer has them", async () => {
        const { rerender } = await render(<Episode label={CHAPTERS} />);
        const link = getLink("0:06");

        await rerender(<Episode label="No chapters" />);

        await expect(userEvent.click(link)).rejects.toThrow();
        expect(screen.getByName("activated")).toHaveProperty("label", "");
    });
});
