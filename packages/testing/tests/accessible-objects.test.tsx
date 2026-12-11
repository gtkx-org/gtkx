import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { type GtkDrawingAreaProps, GtkLabel, GtkStack, GtkStackPage } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render, screen } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

const asAccessible = (object: GObject.Object): Gtk.Accessible => object as Gtk.Accessible;

class PointBase extends GObject.Object implements Gtk.AccessibleImpl {
    owner: Gtk.Widget | null = null;
    next: Gtk.Accessible | null = null;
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
        return this.owner;
    }

    vfuncGetFirstAccessibleChild(): Gtk.Accessible | null {
        return null;
    }

    vfuncGetNextAccessibleSibling(): Gtk.Accessible | null {
        return this.next;
    }

    vfuncGetBounds(): [boolean, number, number, number, number] {
        return [true, 10, 10, 20, 20];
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

const renderChart = async (labels: string[]): Promise<Gtk.Accessible[]> => {
    await render(
        <ChartElement
            accessibleRole={Gtk.AccessibleRole.LIST}
            accessibleLabel="Visits"
            contentWidth={100}
            contentHeight={100}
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
