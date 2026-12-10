import * as Gtk from "@gtkx/gi/gtk";

const getChildLabels = (parent: Gtk.Widget | null | undefined): string[] => {
    const labels: string[] = [];

    for (let child = parent?.getFirstChild() ?? null; child !== null; child = child.getNextSibling()) {
        if (child instanceof Gtk.Label) {
            labels.push(child.getLabel());
        }
    }

    return labels;
};

export { getChildLabels };
