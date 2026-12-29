import type * as Adw from "@gtkx/gi/adw";
import type { RefObject } from "react";
import {
    ComboRow,
    type ComboRowProps,
    type Control,
    EntryRow,
    type EntryRowProps,
    FormProvider,
    PasswordEntryRow,
    type PasswordEntryRowProps,
    SpinRow,
    type SpinRowProps,
    SwitchRow,
    type SwitchRowProps,
    useForm,
} from "@gtkx/forms";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { GtkAdjustment, GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, useState } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";

type FormValues = {
    count: number;
    isEnabled: boolean;
    name: string;
    password: string;
    sort: string;
};

type FormRefs = {
    comboRef: RefObject<Adw.ComboRow | null>;
    entryRef: RefObject<Adw.EntryRow | null>;
    passwordRef: RefObject<Adw.PasswordEntryRow | null>;
    spinRef: RefObject<Adw.SpinRow | null>;
    switchRef: RefObject<Adw.SwitchRow | null>;
};

type ResetFieldsProps = FormRefs & { control: Control<FormValues> };
type WideningFormProps = Pick<FormRefs, "entryRef" | "spinRef"> & { isWide: boolean };

const SORT_ITEMS = [
    { id: "name", value: "By name" },
    { id: "date", value: "By date" },
];

const DEFAULT_VALUES: FormValues = { count: 0, isEnabled: false, name: "", password: "", sort: "name" };
const SET_VALUES: FormValues = { count: 4, isEnabled: true, name: "Grace", password: "compiler", sort: "date" };

const createFormRefs = (): FormRefs => ({
    comboRef: createRef<Adw.ComboRow>(),
    entryRef: createRef<Adw.EntryRow>(),
    passwordRef: createRef<Adw.PasswordEntryRow>(),
    spinRef: createRef<Adw.SpinRow>(),
    switchRef: createRef<Adw.SwitchRow>(),
});

const requireRef = <T,>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("Expected the form row to be mounted");
    }

    return ref.current;
};

const ResetFields = ({ comboRef, control, entryRef, passwordRef, spinRef, switchRef }: ResetFieldsProps) => (
    <AdwPreferencesGroup>
        <EntryRow ref={entryRef} control={control} name="name" title="Name" />
        <PasswordEntryRow ref={passwordRef} name="password" title="Password" />
        <SwitchRow ref={switchRef} name="isEnabled" title="Enabled" />
        <SpinRow
            ref={spinRef}
            name="count"
            title="Count"
            adjustment={<GtkAdjustment lower={0} upper={10} stepIncrement={1} pageIncrement={1} />}
        />
        <ComboRow
            ref={comboRef}
            control={control}
            name="sort"
            title="Sort"
            items={SORT_ITEMS}
            renderItem={({ item }) => <GtkLabel>{item.toUpperCase()}</GtkLabel>}
        />
    </AdwPreferencesGroup>
);

const ResetForm = (refs: FormRefs): ReactNode => {
    const form = useForm<FormValues>({ defaultValues: DEFAULT_VALUES });

    const applyValues = (): void => {
        form.setValue("count", SET_VALUES.count);
        form.setValue("isEnabled", SET_VALUES.isEnabled);
        form.setValue("name", SET_VALUES.name);
        form.setValue("password", SET_VALUES.password);
        form.setValue("sort", SET_VALUES.sort);
    };

    return (
        <FormProvider {...form}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <ResetFields {...refs} control={form.control} />
                <GtkButton label="Set values" onClicked={applyValues} />
                <GtkButton
                    label="Reset"
                    onClicked={() => {
                        form.reset();
                    }}
                />
            </GtkBox>
        </FormProvider>
    );
};

const ValidationForm = ({ entryRef }: { entryRef: RefObject<Adw.EntryRow | null> }): ReactNode => {
    const form = useForm<{ guests: number; name: string }>({ defaultValues: { guests: 0, name: "" } });
    const [submitted, setSubmitted] = useState("Not submitted");

    const submit = form.handleSubmit(({ guests, name }) => {
        setSubmitted(`${name}|${guests}`);
    });

    const handleSubmit = (): void => {
        void submit();
    };

    return (
        <FormProvider {...form}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <AdwPreferencesGroup>
                    <EntryRow
                        ref={entryRef}
                        name="name"
                        title="Name"
                        cssClasses={["custom"]}
                        tooltipText="Original tooltip"
                        rules={{ required: "Name is required" }}
                    />
                    <SpinRow
                        name="guests"
                        title="Guests"
                        adjustment={<GtkAdjustment lower={0} upper={10} stepIncrement={1} pageIncrement={1} />}
                        rules={{ min: { value: 1, message: "Invite a guest" } }}
                    />
                </AdwPreferencesGroup>
                <GtkButton label="Submit" onClicked={handleSubmit} />
                <GtkLabel name="submitted-name">{submitted}</GtkLabel>
            </GtkBox>
        </FormProvider>
    );
};

const DisabledForm = ({ disabledRef }: { disabledRef: RefObject<Adw.EntryRow | null> }): ReactNode => {
    const form = useForm<{ disabled: string; insensitive: string }>({
        defaultValues: { disabled: "omit me", insensitive: "keep me" },
    });

    const [submitted, setSubmitted] = useState("Not submitted");

    const submit = form.handleSubmit((values) => {
        setSubmitted(JSON.stringify(values));
    });

    return (
        <FormProvider {...form}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <AdwPreferencesGroup>
                    <EntryRow ref={disabledRef} name="disabled" title="Disabled" disabled />
                    <EntryRow name="insensitive" title="Insensitive" sensitive={false} />
                </AdwPreferencesGroup>
                <GtkButton
                    label="Submit disabled"
                    onClicked={() => {
                        void submit();
                    }}
                />
                <GtkLabel name="disabled-values">{submitted}</GtkLabel>
            </GtkBox>
        </FormProvider>
    );
};

const BlurForm = ({ entryRef }: { entryRef: RefObject<Adw.EntryRow | null> }): ReactNode => {
    const form = useForm<{ name: string }>({ defaultValues: { name: "" }, mode: "onBlur" });

    return (
        <FormProvider {...form}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <AdwPreferencesGroup>
                    <EntryRow ref={entryRef} name="name" title="Name" rules={{ required: "Name is required" }} />
                </AdwPreferencesGroup>
                <GtkButton label="Leave field" />
                <GtkLabel name="touched-state">
                    {form.formState.touchedFields.name === true ? "Touched" : "Untouched"}
                </GtkLabel>
            </GtkBox>
        </FormProvider>
    );
};

const WideningForm = ({ entryRef, spinRef, isWide }: WideningFormProps): ReactNode => {
    const form = useForm<{ code: string; weight: number }>({ defaultValues: { code: "abcde", weight: 30 } });

    return (
        <FormProvider {...form}>
            <AdwPreferencesGroup>
                <SpinRow
                    ref={spinRef}
                    name="weight"
                    title="Weight"
                    adjustment={
                        <GtkAdjustment lower={0} upper={isWide ? 40 : 29} stepIncrement={1} pageIncrement={1} />
                    }
                />
                <EntryRow ref={entryRef} name="code" title="Code" maxLength={isWide ? 10 : 4} />
            </AdwPreferencesGroup>
        </FormProvider>
    );
};

const SwappedRangeForm = ({ spinRef, upper }: Pick<FormRefs, "spinRef"> & { upper: number }): ReactNode => {
    const form = useForm<{ weight: number }>({ defaultValues: { weight: 30 } });

    return (
        <FormProvider {...form}>
            <AdwPreferencesGroup>
                <SpinRow
                    ref={spinRef}
                    name="weight"
                    title="Weight"
                    adjustment={<GtkAdjustment key={upper} lower={0} upper={upper} stepIncrement={1} />}
                />
            </AdwPreferencesGroup>
        </FormProvider>
    );
};

const OutOfRangeForm = ({ entryRef, spinRef }: Pick<FormRefs, "entryRef" | "spinRef">): ReactNode => {
    const form = useForm<{ code: string; weight: number }>({ defaultValues: { code: "abcdefghij", weight: 30 } });
    const [submitted, setSubmitted] = useState("Not submitted");

    const submit = form.handleSubmit((values) => {
        setSubmitted(`${values.code}|${values.weight}`);
    });

    return (
        <FormProvider {...form}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <AdwPreferencesGroup>
                    <SpinRow
                        ref={spinRef}
                        name="weight"
                        title="Weight"
                        adjustment={<GtkAdjustment lower={0} upper={20} stepIncrement={1} pageIncrement={1} />}
                    />
                    <EntryRow ref={entryRef} name="code" title="Code" maxLength={4} />
                </AdwPreferencesGroup>
                <GtkButton
                    label="Submit out of range"
                    onClicked={() => {
                        void submit();
                    }}
                />
                <GtkLabel name="out-of-range-values">{submitted}</GtkLabel>
            </GtkBox>
        </FormProvider>
    );
};

describe("forms - edge cases", () => {
    it("leaves the starting value of every row to the form", () => {
        expectTypeOf<EntryRowProps>().not.toHaveProperty("defaultText");
        expectTypeOf<PasswordEntryRowProps>().not.toHaveProperty("defaultText");
        expectTypeOf<SwitchRowProps>().not.toHaveProperty("defaultActive");
        expectTypeOf<SpinRowProps>().not.toHaveProperty("defaultText");
        expectTypeOf<ComboRowProps>().not.toHaveProperty("defaultSelected");
    });

    it("takes any string as the id of a choice", () => {
        type SortRowProps = ComboRowProps<{ sort: "newest" | "oldest" }, "sort">;
        expectTypeOf<NonNullable<SortRowProps["items"]>[number]["id"]>().toEqualTypeOf<string>();
        expectTypeOf<Parameters<NonNullable<SortRowProps["onSelectionChanged"]>>>().toEqualTypeOf<[string | null]>();
    });

    it("applies programmatic values and resets every row to falsy defaults", async () => {
        const refs = createFormRefs();
        await render(<ResetForm {...refs} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Set values" }));

        await waitFor(() => {
            expect(requireRef(refs.entryRef).getText()).toBe("Grace");
            expect(requireRef(refs.passwordRef).getText()).toBe("compiler");
            expect(requireRef(refs.switchRef)).toBeChecked();
            expect(requireRef(refs.spinRef).getValue()).toBe(4);
            expect(requireRef(refs.comboRef)).toHaveObjectProperty("selected", 1);
            expect(screen.getByText("BY DATE")).toBeVisible();
        });

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Reset" }));

        await waitFor(() => {
            expect(requireRef(refs.entryRef).getText()).toBe("");
            expect(requireRef(refs.passwordRef).getText()).toBe("");
            expect(requireRef(refs.switchRef)).not.toBeChecked();
            expect(requireRef(refs.spinRef).getValue()).toBe(0);
            expect(requireRef(refs.comboRef)).toHaveObjectProperty("selected", 0);
        });
    });

    it("focuses and marks an invalid row, then restores native presentation after correction", async () => {
        const entryRef = createRef<Adw.EntryRow>();
        await render(<ValidationForm entryRef={entryRef} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Submit" }));
        const entry = requireRef(entryRef);
        expect(entry).toHaveClass("custom", "error");
        expect(entry).toBeInvalid();
        expect(entry.getDelegate()?.isFocus()).toBe(true);
        const text = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" });
        const guests = screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { name: "Guests", as: Gtk.SpinButton });
        expect(text).toBeInvalid();
        expect(guests).toBeInvalid();
        expect(screen.getByName("submitted-name")).toHaveTextContent("Not submitted");
        await userEvent.type(entry, "Ada");
        await userEvent.clear(guests);
        await userEvent.type(guests, "2");

        await act(() => {
            guests.update();
        });

        await waitFor(() => {
            expect(entry).toHaveClass("custom");
            expect(entry).not.toHaveClass("error");
            expect(entry).toBeValid();
            expect(text).toBeValid();
            expect(guests).toBeValid();
            expect(entry.getTooltipText()).toBe("Original tooltip");
        });

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Submit" }));
        expect(await screen.findByName("submitted-name")).toHaveTextContent("Ada|2");
    });

    it("omits disabled fields while preserving insensitive field values", async () => {
        const disabledRef = createRef<Adw.EntryRow>();
        await render(<DisabledForm disabledRef={disabledRef} />);
        expect(requireRef(disabledRef)).toBeDisabled();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Submit disabled" }));
        expect(await screen.findByName("disabled-values")).toHaveTextContent('{"insensitive":"keep me"}');
    });

    it("marks a field touched and validates when focus leaves its native subtree", async () => {
        const entryRef = createRef<Adw.EntryRow>();
        await render(<BlurForm entryRef={entryRef} />);
        await userEvent.click(requireRef(entryRef));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Leave field" }));

        await waitFor(() => {
            expect(screen.getByName("touched-state")).toHaveTextContent("Touched");
            expect(requireRef(entryRef)).toBeInvalid();
        });
    });

    it("keeps a value the row cannot show and marks the row invalid until an edit replaces it", async () => {
        const refs = createFormRefs();
        await render(<OutOfRangeForm entryRef={refs.entryRef} spinRef={refs.spinRef} />);
        const spin = requireRef(refs.spinRef);
        const entry = requireRef(refs.entryRef);

        await waitFor(() => {
            expect(spin).toHaveClass("error");
            expect(spin).toBeInvalid();
            expect(entry).toHaveClass("error");
            expect(entry).toBeInvalid();
        });

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Submit out of range" }));
        expect(await screen.findByName("out-of-range-values")).toHaveTextContent("abcdefghij|30");
        await userEvent.clear(entry);
        await userEvent.type(entry, "abc");

        await waitFor(() => {
            expect(entry).not.toHaveClass("error");
            expect(entry).toBeValid();
        });

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Submit out of range" }));
        expect(await screen.findByName("out-of-range-values")).toHaveTextContent("abc|30");
        expect(spin).toBeInvalid();
    });

    it("clears the mark of a row when an edit reaches the value the form holds", async () => {
        const refs = createFormRefs();

        const { rerender } = await render(
            <WideningForm entryRef={refs.entryRef} spinRef={refs.spinRef} isWide={false} />,
        );

        const spin = requireRef(refs.spinRef);
        const entry = requireRef(refs.entryRef);
        expect(spin).toBeInvalid();
        expect(entry).toBeInvalid();
        await rerender(<WideningForm entryRef={refs.entryRef} spinRef={refs.spinRef} isWide />);
        await userEvent.type(entry, "e");
        await userEvent.keyboard(spin, "{ArrowUp}");
        expect(spin.getValue()).toBe(30);
        expect(entry.getText()).toBe("abcde");

        await waitFor(() => {
            expect(spin).toBeValid();
            expect(entry).toBeValid();
        });
    });

    it("marks a row for as long as its range excludes the value the form holds", async () => {
        const spinRef = createRef<Adw.SpinRow>();
        const { rerender } = await render(<SwappedRangeForm spinRef={spinRef} upper={40} />);
        expect(spinRef.current).toBeValid();
        await rerender(<SwappedRangeForm spinRef={spinRef} upper={20} />);
        expect(spinRef.current).toHaveObjectProperty("value", 20);
        expect(spinRef.current).toBeInvalid();
        await rerender(<SwappedRangeForm spinRef={spinRef} upper={40} />);
        expect(spinRef.current).toHaveObjectProperty("value", 30);
        expect(spinRef.current).toBeValid();
    });
});
