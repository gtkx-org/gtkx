import type * as Gtk from "@gtkx/gi/gtk";
import type { GtkFlowBoxProps } from "@gtkx/jsx/gtk";
import { defineBehavior } from "@gtkx/react/config";

declare module "@gtkx/jsx/gtk" {
    interface GtkFlowBoxProps {
        selectedIndex?: number;
    }
}

const flowBoxSelection = defineBehavior<Gtk.FlowBox, GtkFlowBoxProps>({
    update: () => ["selectedIndex"],
    committed: (flowBox, { selectedIndex }) => {
        const child = selectedIndex === undefined ? null : flowBox.getChildAtIndex(selectedIndex);

        if (child !== null && !child.isSelected()) {
            flowBox.selectChild(child);
        }
    },
});

export { flowBoxSelection };
