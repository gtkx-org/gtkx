import type { ComboRowProps } from "@gtkx/components";
import type * as Adw from "@gtkx/gi/adw";
import { ComboRow } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { GtkLabel, GtkListBox } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, type Ref } from "react";
import { describe, expect, it, vi } from "vitest";

type ProbeProps = {
    comboRef: Ref<Adw.ComboRow>;
};

type ComboShellProps = ComboRowProps<string, string> & ProbeProps;

const items = [
    { id: "title", value: "By title" },
    { id: "date", value: "By date" },
    { id: "size", value: "By size" },
];

const ComboShell = ({ comboRef, ...props }: ComboShellProps): ReactNode => (
    <GtkListBox>
        <ComboRow ref={comboRef} title="Sort Order" {...props} />
    </GtkListBox>
);

const ComboProbe = ({ selectedId, comboRef }: ProbeProps & { selectedId: string }): ReactNode => (
    <ComboShell comboRef={comboRef} items={items} selectedId={selectedId} />
);

const SectionedComboProbe = ({ comboRef }: ProbeProps): ReactNode => (
    <ComboShell
        comboRef={comboRef}
        sections={[
            {
                id: "ascending",
                value: "Ascending",
                data: [
                    { id: "title", value: "By title" },
                    { id: "date", value: "By date" },
                ],
            },
        ]}
        selectedId="title"
        renderHeader={({ section: value }) => <GtkLabel>{value}</GtkLabel>}
    />
);

const TemplatedComboProbe = ({ comboRef }: ProbeProps): ReactNode => (
    <ComboShell
        comboRef={comboRef}
        items={items}
        selectedId="date"
        renderItem={({ item: value }) => <GtkLabel>{`Sorted ${value.toLowerCase()}`}</GtkLabel>}
    />
);

const openComboList = async (combo: Adw.ComboRow | null): Promise<void> => {
    if (!combo) {
        throw new Error("Expected a ComboRow");
    }

    await userEvent.click(combo);
};

describe("render - ComboRow", () => {
    it("applies selectedId to the model selection", async () => {
        const ref = createRef<Adw.ComboRow>();
        await render(<ComboProbe selectedId="date" comboRef={ref} />);
        expect(ref.current).toHaveObjectProperty("selected", 1);
    });

    it("renders the selected item in the row display", async () => {
        const ref = createRef<Adw.ComboRow>();
        await render(<ComboProbe selectedId="date" comboRef={ref} />);
        expect(await screen.findAllByText("By date")).toHaveLength(1);
        expect(screen.queryAllByText("By size")).toHaveLength(0);
        await openComboList(ref.current);

        await waitFor(() => {
            expect(screen.getAllByText("By date")).toHaveLength(2);
            expect(screen.getAllByText("By size")).toHaveLength(1);
        });

        for (const label of screen.getAllByText(/^By /)) {
            expect(label).toHaveObjectProperty("ellipsize", Pango.EllipsizeMode.END);
            expect(label).toHaveObjectProperty("maxWidthChars", 20);
            expect(label).toHaveObjectProperty("widthChars", 1);
        }
    });

    it("updates the row display when selectedId changes", async () => {
        const ref = createRef<Adw.ComboRow>();
        const { rerender } = await render(<ComboProbe selectedId="title" comboRef={ref} />);
        await rerender(<ComboProbe selectedId="size" comboRef={ref} />);
        expect(ref.current).toHaveObjectProperty("selected", 2);
        expect(await screen.findAllByText("By size")).toHaveLength(1);
        expect(screen.queryAllByText("By title")).toHaveLength(0);
        await openComboList(ref.current);

        await waitFor(() => {
            expect(screen.getAllByText("By size")).toHaveLength(2);
            expect(screen.getAllByText("By title")).toHaveLength(1);
        });
    });

    it("renders a section header through the header factory, not as a popup item", async () => {
        const ref = createRef<Adw.ComboRow>();
        await render(<SectionedComboProbe comboRef={ref} />);
        await screen.findAllByText("By title");
        expect(screen.queryAllByText("Ascending")).toHaveLength(0);
        await openComboList(ref.current);

        await waitFor(() => {
            expect(screen.getAllByText("Ascending")).toHaveLength(1);
        });
    });

    it("shows the selected item as its subtitle with useSubtitle", async () => {
        const ref = createRef<Adw.ComboRow>();
        const { rerender } = await render(<ComboShell comboRef={ref} items={items} selectedId="date" useSubtitle />);
        expect(ref.current).toHaveObjectProperty("subtitle", "By date");
        await rerender(<ComboShell comboRef={ref} items={items} selectedId="size" useSubtitle />);
        expect(ref.current).toHaveObjectProperty("subtitle", "By size");
        const renamed = items.map((item) => (item.id === "size" ? { ...item, value: "By file size" } : item));
        await rerender(<ComboShell comboRef={ref} items={renamed} selectedId="size" useSubtitle />);
        expect(ref.current).toHaveObjectProperty("subtitle", "By file size");
    });

    it("shows the itemText of a structured value as its subtitle with useSubtitle", async () => {
        const ref = createRef<Adw.ComboRow>();

        const draw = (label: string): ReactNode => (
            <GtkListBox>
                <ComboRow
                    ref={ref}
                    items={[{ id: "date", value: { label } }]}
                    itemText={(order) => order.label}
                    selectedId="date"
                    useSubtitle
                />
            </GtkListBox>
        );

        const { rerender } = await render(draw("By date"));
        expect(ref.current).toHaveObjectProperty("subtitle", "By date");
        await rerender(draw("By creation date"));
        expect(ref.current).toHaveObjectProperty("subtitle", "By creation date");
    });

    it("keeps the app's expression for its subtitle when the selected item changes its text", async () => {
        const ref = createRef<Adw.ComboRow>();
        const props = { comboRef: ref, expression: Gtk.ConstantExpression.newForValue("Sorted"), useSubtitle: true };
        const { rerender } = await render(<ComboShell {...props} items={items} selectedId="size" />);
        expect(ref.current).toHaveObjectProperty("subtitle", "Sorted");
        const renamed = items.map((item) => (item.id === "size" ? { ...item, value: "By file size" } : item));
        await rerender(<ComboShell {...props} items={renamed} selectedId="size" />);
        expect(ref.current).toHaveObjectProperty("subtitle", "Sorted");
    });

    it("does not report the expression it replaces when the selected item changes its text", async () => {
        const ref = createRef<Adw.ComboRow>();
        const onNotifyExpression = vi.fn<() => void>();
        const props = { comboRef: ref, onNotifyExpression, useSubtitle: true };
        const { rerender } = await render(<ComboShell {...props} items={items} selectedId="size" />);
        const renamed = items.map((item) => (item.id === "size" ? { ...item, value: "By file size" } : item));
        await rerender(<ComboShell {...props} items={renamed} selectedId="size" />);
        expect(ref.current).toHaveObjectProperty("subtitle", "By file size");
        expect(onNotifyExpression).not.toHaveBeenCalled();
    });

    it("renders custom item templates", async () => {
        const ref = createRef<Adw.ComboRow>();
        await render(<TemplatedComboProbe comboRef={ref} />);
        expect(await screen.findAllByText("Sorted by date")).toHaveLength(1);
        expect(screen.queryAllByText("By date")).toHaveLength(0);
    });
});

describe("ComboRow controlled selection", () => {
    it("restores selectedId after the user selects another item", async () => {
        const ref = createRef<Adw.ComboRow>();
        const selectionChanges: (string | null)[] = [];

        const onSelectionChanged = (id: string | null): void => {
            selectionChanges.push(id);
        };

        await render(
            <ComboShell comboRef={ref} items={items} selectedId="title" onSelectionChanged={onSelectionChanged} />,
        );

        if (ref.current === null) {
            throw new TypeError("Expected a ComboRow");
        }

        await userEvent.selectOptions(ref.current, 1);

        await waitFor(() => {
            expect(selectionChanges).toEqual(["date"]);
            expect(ref.current).toHaveObjectProperty("selected", 0);
        });
    });
});
