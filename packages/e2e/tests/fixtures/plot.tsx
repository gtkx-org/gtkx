import * as Gtk from "@gtkx/gi/gtk";
import type { GtkDrawingAreaProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { defineBehavior } from "@gtkx/react/config";
import { registerClass } from "@gtkx/runtime";

class PlotBase extends Gtk.DrawingArea {
    labels: string[] = [];
}

const Plot = registerClass(PlotBase, { typeName: "GtkxE2ePlot" });
type Plot = InstanceType<typeof Plot>;

type PlotProps = GtkDrawingAreaProps<Plot> & { labels?: string[] };

const PlotElement = createElementComponent<PlotProps>("GtkxE2ePlot", Plot);

const plotLabels = defineBehavior<Plot, PlotProps>({
    update: (plot, prev, next) => {
        if (next.labels !== prev.labels) {
            plot.labels = next.labels ?? [];
        }

        return ["labels"];
    },
});

export { Plot, PlotElement, plotLabels };
