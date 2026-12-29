import type * as Gtk from "@gtkx/gi/gtk";
import * as Adw from "@gtkx/gi/adw";
import { waitFor } from "@gtkx/testing";
import { expect } from "vitest";

const isOpaque = (widget: Gtk.Widget | null): boolean =>
    widget === null || (widget.getOpacity() === 1 && isOpaque(widget.getParent()));

const findShownDialog = async (content: Gtk.Widget): Promise<Adw.Dialog> => {
    const dialog = content.getAncestor(Adw.Dialog);

    if (!(dialog instanceof Adw.Dialog)) {
        throw new Error("The content is not in a dialog");
    }

    await waitFor(() => {
        expect(content.getMapped() && isOpaque(content)).toBe(true);
    });

    return dialog;
};

export { findShownDialog };
