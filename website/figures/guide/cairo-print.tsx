import * as Gtk from "@gtkx/gi/gtk";
import * as PangoCairo from "@gtkx/gi/pangocairo";
import { GtkButton } from "@gtkx/jsx/gtk";
import { useParentWindow } from "@gtkx/react";

export const createPrint = (lines: string[]): Gtk.PrintOperation => {
    const operation = new Gtk.PrintOperation({ allowAsync: true });
    let linesPerPage = 1;

    operation.connect("begin-print", (context) => {
        const layout = context.createPangoLayout();
        layout.setText("X", -1);
        const [, lineHeight] = layout.getPixelSize();
        linesPerPage = Math.max(
            1,
            Math.floor(context.getHeight() / lineHeight),
        );
        operation.setNPages(
            Math.max(1, Math.ceil(lines.length / linesPerPage)),
        );
    });

    operation.connect("draw-page", (context, page) => {
        const start = page * linesPerPage;
        const layout = context.createPangoLayout();
        layout.setText(lines.slice(start, start + linesPerPage).join("\n"), -1);
        PangoCairo.showLayout(context.getCairoContext(), layout);
    });

    return operation;
};

export const PrintButton = ({ lines }: { lines: string[] }) => {
    const parentWindow = useParentWindow();

    return (
        <GtkButton
            iconName="printer-symbolic"
            tooltipText="Print"
            onClicked={() => {
                createPrint(lines).run(
                    Gtk.PrintOperationAction.PRINT_DIALOG,
                    parentWindow,
                );
            }}
        />
    );
};
