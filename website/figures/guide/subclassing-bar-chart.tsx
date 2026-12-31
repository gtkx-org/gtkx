import * as GObject from "@gtkx/gi/gobject";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import type { GtkDrawingAreaProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { callParent, registerClass } from "@gtkx/runtime";
import { useEffect, useRef } from "react";

class ChartAreaBase extends Gtk.DrawingArea {
    bars: Bar[] = [];

    override vfuncGetFirstAccessibleChild(): Gtk.Accessible | null {
        return this.bars[0] ?? null;
    }
}

const ChartArea = registerClass(ChartAreaBase, {
    typeName: "ExampleChartArea",
});

type ChartArea = InstanceType<typeof ChartArea>;

const ChartAreaElement = createElementComponent<GtkDrawingAreaProps<ChartArea>>(
    "ExampleChartArea",
    ChartArea,
);

class BarBase extends GObject.Object implements Gtk.AccessibleImpl {
    declare accessibleRole: Gtk.AccessibleRole;
    context: Gtk.ATContext | null;
    area: ChartArea;
    day: string;
    index = 0;
    height = 0;

    constructor(area: ChartArea, day: string) {
        super();
        this.accessibleRole = Gtk.AccessibleRole.LIST_ITEM;
        this.context = Gtk.ATContext.create(
            this.accessibleRole,
            this as Bar,
            area.getDisplay(),
        );
        this.area = area;
        this.day = day;
    }

    vfuncGetAtContext(): Gtk.ATContext | null {
        return this.context;
    }

    vfuncGetPlatformState(): boolean {
        return false;
    }

    vfuncGetAccessibleParent(): Gtk.Accessible | null {
        return this.area;
    }

    vfuncGetFirstAccessibleChild(): Gtk.Accessible | null {
        return null;
    }

    vfuncGetNextAccessibleSibling(): Gtk.Accessible | null {
        return this.area.bars[this.index + 1] ?? null;
    }

    vfuncGetBounds(): [boolean, number, number, number, number] {
        return [true, this.index * 40, 100 - this.height, 30, this.height];
    }

    vfuncDispose(): void {
        this.context?.runDispose();
        callParent(Bar, "vfuncDispose", this);
    }
}

const Bar = registerClass(BarBase, {
    typeName: "ExampleBar",
    implements: [Gtk.Accessible],
});

type Bar = InstanceType<typeof Bar>;

type Visit = { day: string; count: number };

export const VisitsChart = ({ visits }: { visits: Visit[] }) => {
    const area = useRef<ChartArea>(null);

    useEffect(() => {
        const chart = area.current;
        if (chart === null) return;

        const dropped = new Set(chart.bars);
        chart.bars = visits.map(({ day, count }, index) => {
            const kept = [...dropped].find((bar) => bar.day === day);
            const bar = kept ?? new Bar(chart, day);
            dropped.delete(bar);
            bar.index = index;
            bar.height = count;
            bar.updateProperty(
                [Gtk.AccessibleProperty.LABEL],
                [`${day}: ${count}`],
            );
            return bar;
        });
        for (const bar of dropped) bar.runDispose();
    }, [visits]);

    useEffect(() => {
        const chart = area.current;

        return () => {
            for (const bar of chart?.bars.splice(0) ?? []) bar.runDispose();
        };
    }, []);

    return (
        <ChartAreaElement
            ref={area}
            accessibleRole={Gtk.AccessibleRole.LIST}
            accessibleLabel="Visits"
            contentWidth={visits.length * 40}
            contentHeight={100}
            drawFunc={(area, cr) => {
                Gdk.cairoSetSourceRgba(cr, area.getColor());
                visits.forEach(({ count }, index) => {
                    cr.rectangle(index * 40, 100 - count, 30, count);
                });
                cr.fill();
            }}
        />
    );
};
