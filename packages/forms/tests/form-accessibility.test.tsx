import type { ReactNode } from "react";
import { EntryRow, PasswordEntryRow, SpinRow, useForm } from "@gtkx/forms";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { GtkAdjustment, GtkBox, GtkButton } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

type SignUp = { name: string; password: string; guests: number };

const checkName = (name: string): string | true => {
    if (name.length === 0) {
        return "Enter a name";
    }

    return name.length < 2 ? "Use at least two letters" : true;
};

const checkPassword = (password: string): string | true => {
    if (password.length === 0) {
        return "Enter a password";
    }

    return password.length < 8 ? "Use at least eight characters" : true;
};

const checkGuests = (guests: number): string | true => {
    if (guests === 0) {
        return "Invite a guest";
    }

    return guests > 6 ? "Invite at most six guests" : true;
};

const SignUpForm = (): ReactNode => {
    const form = useForm<SignUp>({ defaultValues: { name: "", password: "", guests: 0 } });

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <AdwPreferencesGroup>
                <EntryRow
                    control={form.control}
                    name="name"
                    title="Name"
                    accessibleDescription="Letters only"
                    rules={{ validate: checkName }}
                />
                <PasswordEntryRow
                    control={form.control}
                    name="password"
                    title="Password"
                    rules={{ validate: checkPassword }}
                />
                <SpinRow
                    control={form.control}
                    name="guests"
                    title="Guests"
                    adjustment={<GtkAdjustment lower={0} upper={10} stepIncrement={1} pageIncrement={1} />}
                    rules={{ validate: checkGuests }}
                />
            </AdwPreferencesGroup>
            <GtkButton
                label="Save"
                onClicked={() => {
                    void form.handleSubmit(() => {})();
                }}
            />
            <GtkButton
                label="Clear"
                onClicked={() => {
                    form.reset();
                }}
            />
        </GtkBox>
    );
};

const typeGuests = async (guests: Gtk.SpinButton, value: string): Promise<void> => {
    await userEvent.clear(guests);
    await userEvent.type(guests, value);

    await act(() => {
        guests.update();
    });
};

describe("forms - accessibility", () => {
    it("gives the field that takes the focus in text and spin rows the current validation message", async () => {
        await render(<SignUpForm />);
        const name = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" });
        const password = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Password" });
        const guests = screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { name: "Guests", as: Gtk.SpinButton });
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));

        await waitFor(() => {
            expect(name).toHaveAccessibleDescription("Enter a name");
            expect(password).toHaveAccessibleDescription("Enter a password");
            expect(guests).toHaveAccessibleDescription("Invite a guest");
        });

        await userEvent.type(name, "A");
        await userEvent.type(password, "secret");
        await typeGuests(guests, "8");

        await waitFor(() => {
            expect(name).toHaveAccessibleDescription("Use at least two letters");
            expect(password).toHaveAccessibleDescription("Use at least eight characters");
            expect(guests).toHaveAccessibleDescription("Invite at most six guests");
        });

        await userEvent.type(name, "da");
        await userEvent.type(password, "phrase");
        await typeGuests(guests, "2");

        await waitFor(() => {
            expect(name).not.toHaveAccessibleDescription();
            expect(password).not.toHaveAccessibleDescription();
            expect(guests).not.toHaveAccessibleDescription("Invite at most six guests");
        });
    });

    it("says nothing about the validity of a row until it fails, and again after a reset", async () => {
        await render(<SignUpForm />);
        const row = screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: /Name/, as: Adw.EntryRow });
        const name = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" });

        const hasValidity = (): boolean[] =>
            [row, name].map((widget) => Gtk.testAccessibleHasState(widget, Gtk.AccessibleState.INVALID));

        expect(hasValidity()).toEqual([false, false]);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));

        await waitFor(() => {
            expect(row).toBeInvalid();
            expect(name).toBeInvalid();
        });

        await userEvent.type(name, "Ada");

        await waitFor(() => {
            expect(row).toBeValid();
            expect(name).toBeValid();
        });

        expect(hasValidity()).toEqual([true, true]);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Clear" }));

        await waitFor(() => {
            expect(hasValidity()).toEqual([false, false]);
        });
    });

    it("keeps the row's own accessible props on the row", async () => {
        await render(<SignUpForm />);
        const row = screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: /Name/, as: Adw.EntryRow });
        const name = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" });
        expect(row).toHaveAccessibleDescription("Letters only");
        expect(name).not.toHaveAccessibleDescription();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));

        await waitFor(() => {
            expect(name).toHaveAccessibleDescription("Enter a name");
        });

        expect(row).toHaveAccessibleDescription("Letters only");
    });
});
