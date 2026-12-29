import type { ReactNode } from "react";
import { SpinRow, type SpinRowProps, useForm, type UseFormReturn } from "@gtkx/forms";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { GtkAdjustment, GtkButton } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";

type Values = { minutes: number };

type EditorProps = Partial<SpinRowProps<Values, "minutes">> & {
    minutes?: number;
    onForm?: (form: UseFormReturn<Values>) => void;
    onSave?: (values: Values) => void;
};

const Editor = ({ minutes = 30, onForm, onSave, ...rowProps }: EditorProps): ReactNode => {
    const form = useForm<Values>({ defaultValues: { minutes } });
    const { isDirty } = form.formState;
    onForm?.(form);

    const save = form.handleSubmit((values) => {
        onSave?.(values);
    });

    return (
        <AdwPreferencesGroup
            title={isDirty ? "Edited" : "Saved"}
            headerSuffix={<GtkButton label="_Save" useUnderline onClicked={() => void save()} />}
        >
            <SpinRow
                adjustment={<GtkAdjustment upper={600} stepIncrement={1} />}
                {...rowProps}
                control={form.control}
                name="minutes"
                title="Minutes"
            />
        </AdwPreferencesGroup>
    );
};

const renderEditor = async (
    props: EditorProps = {},
): Promise<{ spin: Gtk.SpinButton; form: UseFormReturn<Values>; readMinutes: () => number }> => {
    const forms: UseFormReturn<Values>[] = [];
    await render(<Editor {...props} onForm={(form) => forms.push(form)} />);
    const spin = screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { name: "Minutes", as: Gtk.SpinButton });
    const [form] = forms;

    if (form === undefined) {
        throw new Error("Expected the form to be mounted");
    }

    return { spin, form, readMinutes: () => form.getValues("minutes") };
};

describe("SpinRow - typing", () => {
    it("submits the number the user is typing", async () => {
        const onSave = vi.fn<(values: Values) => void>();
        const { spin } = await renderEditor({ onSave });
        await userEvent.clear(spin);
        await userEvent.type(spin, "45");
        expect(await screen.findByText("Edited")).toBeVisible();
        await userEvent.keyboard("{Alt>}s{/Alt}");

        await waitFor(() => {
            expect(onSave).toHaveBeenCalledWith({ minutes: 45 });
        });

        expect(spin).toHaveDisplayValue("45");
    });

    it("leaves the text and the cursor alone until the user commits them", async () => {
        const { spin, readMinutes } = await renderEditor({ digits: 2 });
        await userEvent.clear(spin);
        expect(spin).toHaveDisplayValue("");
        expect(readMinutes()).toBe(0);
        await userEvent.type(spin, "1.");
        expect(spin).toHaveDisplayValue("1.");
        expect(spin.getPosition()).toBe(2);
        expect(readMinutes()).toBe(1);
        await userEvent.type(spin, "5");
        expect(readMinutes()).toBe(1.5);
        await userEvent.type(spin, "2", { initialSelectionStart: 1 });
        expect(spin).toHaveDisplayValue("12.5");
        expect(spin.getPosition()).toBe(2);
        expect(readMinutes()).toBe(12.5);
        await userEvent.keyboard("{Enter}");
        expect(spin).toHaveDisplayValue("12.50");
        expect(readMinutes()).toBe(12.5);
    });

    it.each([
        { name: "the end of the range for a number past it", typed: "700", minutes: 600, shown: "600" },
        { name: "the nearest tick", typed: "44", minutes: 45, shown: "45", snapToTicks: true },
        { name: "the part of the text that is a number", typed: "50 min", minutes: 50, shown: "50" },
    ])("reports $name", async ({ typed, minutes, shown, snapToTicks = false }) => {
        const adjustment = <GtkAdjustment upper={600} stepIncrement={5} />;
        const { spin, readMinutes } = await renderEditor({ adjustment, snapToTicks });
        await userEvent.clear(spin);
        await userEvent.type(spin, typed);
        expect(spin).toHaveDisplayValue(typed);
        expect(readMinutes()).toBe(minutes);
        await userEvent.keyboard("{Enter}");
        expect(spin).toHaveDisplayValue(shown);
        expect(readMinutes()).toBe(minutes);
    });

    it("keeps the number from before the edit while the text is not valid under IF_VALID", async () => {
        const { spin, readMinutes } = await renderEditor({ updatePolicy: Gtk.SpinButtonUpdatePolicy.IF_VALID });
        await userEvent.clear(spin);
        await userEvent.type(spin, "450");
        expect(readMinutes()).toBe(450);
        await userEvent.type(spin, "0");
        expect(spin).toHaveDisplayValue("4500");
        expect(readMinutes()).toBe(30);
        await userEvent.keyboard("{Enter}");
        expect(spin).toHaveDisplayValue("30");
        expect(readMinutes()).toBe(30);
    });

    it("reads and shows the number through onInput and onOutput", async () => {
        const { spin, readMinutes } = await renderEditor({
            onInput: (row) => {
                const [hours = 0, minutes = 0] = row.getText().split(":").map(Number);

                return [1, hours * 60 + minutes];
            },
            onOutput: (row) => {
                const minutes = row.getValue();
                row.setText(`${String(Math.floor(minutes / 60))}:${String(minutes % 60).padStart(2, "0")}`);

                return true;
            },
        });

        expect(spin).toHaveDisplayValue("0:30");
        await userEvent.clear(spin);
        await userEvent.type(spin, "1:5");
        expect(spin).toHaveDisplayValue("1:5");
        expect(readMinutes()).toBe(65);
        await userEvent.keyboard("{Enter}");
        expect(spin).toHaveDisplayValue("1:05");
        expect(readMinutes()).toBe(65);
    });

    it("does not read a number back from the rounded text GTK writes for it", async () => {
        const { spin, readMinutes } = await renderEditor();

        await act(() => {
            spin.getAdjustment().setValue(40.25);
        });

        expect(spin).toHaveDisplayValue("40");
        expect(readMinutes()).toBe(40.25);
    });

    it("does not read a number back from the text onOutput writes for it", async () => {
        const { spin, readMinutes } = await renderEditor({
            onOutput: (row) => {
                row.setText(`about ${String(row.getValue())}`);

                return true;
            },
        });

        expect(spin).toHaveDisplayValue("about 30");
        await userEvent.clear(spin);
        await userEvent.type(spin, "45{Enter}");
        expect(spin).toHaveDisplayValue("about 45");
        expect(readMinutes()).toBe(45);
    });

    it("shows the numbers the app sets during an edit without reporting them", async () => {
        const { spin, form } = await renderEditor({ digits: 1 });
        await userEvent.clear(spin);
        await userEvent.type(spin, "45.");

        await act(() => {
            form.reset();
        });

        expect(spin).toHaveDisplayValue("30.0");
        expect(form.formState.isDirty).toBe(false);
        await userEvent.clear(spin);
        await userEvent.type(spin, "7");

        await act(() => {
            form.setValue("minutes", 12);
        });

        expect(spin).toHaveDisplayValue("12.0");
        expect(form.getValues("minutes")).toBe(12);
    });

    it("runs the row's own handlers after the form receives the number", async () => {
        const calls: string[] = [];

        const record = (name: string): void => {
            calls.push(`${name}: ${String(readMinutes())}`);
        };

        const { spin, readMinutes } = await renderEditor({
            minutes: 4,
            onNotifyValue: (value) => {
                record(`value ${String(value)}`);
            },
            onChanged: () => {
                record("changed");
            },
        });

        await userEvent.type(spin, "5");
        expect(calls).toEqual(["value 45: 45", "changed: 45"]);
    });
});
