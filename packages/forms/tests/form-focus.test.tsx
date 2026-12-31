import type * as Adw from "@gtkx/gi/adw";
import { EntryRow, FormProvider, PasswordEntryRow, SpinRow, useForm } from "@gtkx/forms";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwDialog,
    AdwExpanderRow,
    AdwPreferencesGroup,
    AdwViewStack,
    AdwViewStackPage,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GtkAdjustment, GtkBox, GtkButton, GtkRevealer } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, type Ref, useEffect, useState } from "react";
import { describe, expect, it } from "vitest";

type RowCase = {
    name: string;
    role: Gtk.AccessibleRole;
    value: string | number;
    typed: string;
    added: string;
    draw: () => ReactNode;
};

type PlaceCase = {
    place: string;
    draw: (row: ReactNode) => ReactNode;
};

type OpeningCase = {
    opening: string;
    button: string;
    name: string;
    draw: () => ReactNode;
};

const REJECTED = { validate: (): string => "Choose another value" };
const REQUIRED = { required: "Enter a host" };

const ROWS: RowCase[] = [
    {
        name: "EntryRow",
        role: Gtk.AccessibleRole.TEXT_BOX,
        value: "",
        typed: "Internal",
        added: " tools",
        draw: () => <EntryRow name="value" title="Value" rules={REJECTED} />,
    },
    {
        name: "PasswordEntryRow",
        role: Gtk.AccessibleRole.TEXT_BOX,
        value: "",
        typed: "correct",
        added: " horse",
        draw: () => <PasswordEntryRow name="value" title="Value" rules={REJECTED} />,
    },
    {
        name: "SpinRow",
        role: Gtk.AccessibleRole.SPIN_BUTTON,
        value: 0,
        typed: "7",
        added: "0",
        draw: () => (
            <SpinRow
                name="value"
                title="Value"
                adjustment={<GtkAdjustment lower={0} upper={100} stepIncrement={1} />}
                rules={REJECTED}
            />
        ),
    },
];

const PLACES: PlaceCase[] = [
    { place: "in a closed expander row", draw: (row) => <AdwExpanderRow title="Proxy">{row}</AdwExpanderRow> },
    { place: "in a closed revealer", draw: (row) => <GtkRevealer>{row}</GtkRevealer> },
    { place: "in an invisible box", draw: (row) => <GtkBox visible={false}>{row}</GtkBox> },
    { place: "in an insensitive box", draw: (row) => <GtkBox sensitive={false}>{row}</GtkBox> },
    { place: "in a box that cannot take the focus", draw: (row) => <GtkBox canFocus={false}>{row}</GtkBox> },
    {
        place: "on another page of a view stack",
        draw: (row) => (
            <AdwViewStack>
                <AdwViewStackPage name="general" title="General">
                    <GtkButton label="General" />
                </AdwViewStackPage>
                <AdwViewStackPage name="proxy" title="Proxy">
                    {row}
                </AdwViewStackPage>
            </AdwViewStack>
        ),
    },
];

const OPENINGS: OpeningCase[] = [
    { opening: "an expander row", button: "Save", name: "Host", draw: () => <OpeningForm /> },
    { opening: "a dialog", button: "Edit", name: "Port", draw: () => <DialogOpener /> },
];

const RowForm = ({ row }: { row: RowCase }): ReactNode => {
    const form = useForm({ defaultValues: { value: row.value } });

    return (
        <FormProvider {...form}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <AdwPreferencesGroup>{row.draw()}</AdwPreferencesGroup>
                <GtkButton
                    label="Save"
                    onClicked={() => {
                        void form.handleSubmit(() => {})();
                    }}
                />
                <GtkButton
                    label="Go to value"
                    onClicked={() => {
                        form.setFocus("value");
                    }}
                />
            </GtkBox>
        </FormProvider>
    );
};

const PlaceForm = ({ place, hostRef }: { place: PlaceCase; hostRef: Ref<Adw.EntryRow> }): ReactNode => {
    const { control, handleSubmit } = useForm({ defaultValues: { host: "" } });

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton
                label="Save"
                onClicked={() => {
                    void handleSubmit(() => {})();
                }}
            />
            <AdwPreferencesGroup>
                {place.draw(<EntryRow ref={hostRef} control={control} name="host" title="Host" rules={REQUIRED} />)}
            </AdwPreferencesGroup>
        </GtkBox>
    );
};

const OpeningForm = (): ReactNode => {
    const { control, handleSubmit } = useForm({ defaultValues: { host: "" } });
    const [isExpanded, setIsExpanded] = useState(false);

    const showErrors = (): void => {
        setIsExpanded(true);
    };

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton
                label="Save"
                onClicked={() => {
                    void handleSubmit(() => {}, showErrors)();
                }}
            />
            <AdwPreferencesGroup>
                <AdwExpanderRow
                    title="Proxy"
                    expanded={isExpanded}
                    onNotifyExpanded={(expanded) => {
                        setIsExpanded(expanded);
                    }}
                >
                    <EntryRow control={control} name="host" title="Host" rules={REQUIRED} />
                </AdwExpanderRow>
            </AdwPreferencesGroup>
        </GtkBox>
    );
};

const DialogForm = (): ReactNode => {
    const { control, setFocus } = useForm({ defaultValues: { host: "", port: "" } });

    useEffect(() => {
        setFocus("port");
    }, [setFocus]);

    return (
        <AdwDialog title="Proxy">
            <AdwPreferencesGroup>
                <EntryRow control={control} name="host" title="Host" />
                <EntryRow control={control} name="port" title="Port" />
            </AdwPreferencesGroup>
        </AdwDialog>
    );
};

const DialogOpener = (): ReactNode => {
    const [isOpen, setIsOpen] = useState(false);

    return (
        <GtkBox>
            <GtkButton
                label="Edit"
                onClicked={() => {
                    setIsOpen(true);
                }}
            />
            {isOpen && <DialogForm />}
        </GtkBox>
    );
};

describe.each(ROWS)("the focus of an invalid $name", (row) => {
    const renderRow = async (): Promise<Gtk.Accessible> => {
        await render(<RowForm row={row} />);
        const field = screen.getByRole(row.role, { name: "Value" });
        await userEvent.clear(field);
        await userEvent.type(field, row.typed);

        return field;
    };

    it("lets the user type on after a failed submit", async () => {
        const field = await renderRow();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));

        await waitFor(() => {
            expect(field).toBeInvalid();
        });

        await userEvent.keyboard(row.added);
        expect(field).toHaveDisplayValue(row.typed + row.added);
    });

    it("lets the user type on after setFocus", async () => {
        const field = await renderRow();
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Go to value" });
        await userEvent.click(button);

        await waitFor(() => {
            expect(button).not.toHaveFocus();
        });

        await userEvent.keyboard(row.added);
        expect(field).toHaveDisplayValue(row.typed + row.added);
    });
});

describe("the focus of a form", () => {
    it.each(PLACES)("stays where it is when the invalid row is $place", async (place) => {
        const hostRef = createRef<Adw.EntryRow>();
        await render(<PlaceForm place={place} hostRef={hostRef} />);
        const save = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" });
        await userEvent.click(save);

        await waitFor(() => {
            expect(hostRef.current).toBeInvalid();
        });

        expect(save).toHaveFocus();
    });

    it.each(OPENINGS)("moves to a row once $opening shows it", async ({ button, name, draw }) => {
        const wereMapped: boolean[] = [];

        await render(
            <AdwWindow
                defaultWidth={600}
                defaultHeight={500}
                onNotifyFocusWidget={(focus) => {
                    if (focus !== null) {
                        wereMapped.push(focus.getMapped());
                    }
                }}
            >
                {draw()}
            </AdwWindow>,
            { areAnimationsEnabled: true },
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: button }));

        await waitFor(() => {
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name })).toHaveFocus();
        });

        expect(wereMapped).not.toContain(false);
    });
});
