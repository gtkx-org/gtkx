import type * as Gtk from "@gtkx/gi/gtk";
import type { GtkFlowBoxProps } from "@gtkx/jsx/gtk";
import { defineBehavior } from "@gtkx/react/config";

declare module "@gtkx/jsx/gtk" {
    interface GtkFlowBoxProps {
        chosenIndex?: number;
    }
}

const flowBoxSelection = defineBehavior<Gtk.FlowBox, GtkFlowBoxProps>({
    update: () => ["chosenIndex"],
    committed: (flowBox, { chosenIndex }) => {
        const child = chosenIndex === undefined ? null : flowBox.getChildAtIndex(chosenIndex);

        if (child !== null && !child.isSelected()) {
            flowBox.selectChild(child);
        }
    },
});

export { flowBoxSelection };
