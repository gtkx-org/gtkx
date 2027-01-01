import * as Gtk from "@gtkx/gi/gtk";
import { GtkPrintOperation } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { render, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DELETE_PREVIEW = "rm -f %f %s";

const drawMark = (context: Gtk.PrintContext): void => {
    const cr = context.getCairoContext();
    cr.rectangle(0, 0, 50, 50);
    cr.fill();
};

const drawLater = (operation: Gtk.PrintOperation, context: Gtk.PrintContext): void => {
    operation.setDeferDrawing();

    setTimeout(() => {
        drawMark(context);
        operation.drawPageFinish();
    }, 0);
};

describe("print previews without the Print portal", () => {
    const settings = Gtk.Settings.getDefault();
    const previewCommand = settings?.gtkPrintPreviewCommand ?? null;

    beforeEach(() => {
        settings?.setProperty("gtk-print-preview-command", DELETE_PREVIEW);
    });

    afterEach(() => {
        settings?.setProperty("gtk-print-preview-command", previewCommand);
    });

    it.each([
        ["at once", (_operation: Gtk.PrintOperation, context: Gtk.PrintContext) => drawMark(context)],
        ["later", drawLater],
    ])("finish a preview whose pages are drawn %s", async (_when, draw) => {
        const operation = createRef<Gtk.PrintOperation>();
        const onDone = vi.fn();

        await render(
            createPortal(
                <GtkPrintOperation
                    ref={operation}
                    allowAsync
                    nPages={2}
                    onDrawPage={(context, _page, self) => draw(self, context)}
                    onDone={(result) => {
                        onDone(result);
                    }}
                />,
                rootElement,
            ),
        );

        operation.current?.run(Gtk.PrintOperationAction.PREVIEW, null);

        await waitFor(() => {
            expect(onDone).toHaveBeenCalledExactlyOnceWith(Gtk.PrintOperationResult.APPLY);
        });
    });
});
