import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwAlertDialog } from "@gtkx/jsx/adw";
import { GtkApplication, GtkApplicationWindow } from "@gtkx/jsx/gtk";
import { render, userEvent, waitFor, within } from "@gtkx/testing";
import { createRef } from "react";
import { expect, it, vi } from "vitest";

it("warns when an alert dialog's onResponse runs but the app keeps rendering it", async () => {
    const dialogRef = createRef<Adw.AlertDialog>();
    const stderr = vi.spyOn(process.stderr, "write");

    await render(
        <GtkApplication applicationId="org.gtkx.alertwarnings" flags={Gio.ApplicationFlags.NON_UNIQUE}>
            <GtkApplicationWindow defaultWidth={100} defaultHeight={100}>
                <AdwAlertDialog
                    ref={dialogRef}
                    heading="Unlock"
                    responses={[{ id: "unlock", label: "Unlock" }]}
                    onResponse={() => undefined}
                />
            </GtkApplicationWindow>
        </GtkApplication>,
    );

    const dialog = dialogRef.current;

    if (dialog === null) {
        throw new Error("Alert dialog ref was not populated");
    }

    await userEvent.click(within(dialog).getByRole(Gtk.AccessibleRole.BUTTON, { name: "Unlock" }));
    expect(dialog).not.toBeRooted();

    await waitFor(() => {
        expect(stderr).toHaveBeenCalled();
    });
});
