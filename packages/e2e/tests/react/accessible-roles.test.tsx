import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwSpinRow } from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkCalendar,
    GtkCheckButton,
    GtkEditableLabel,
    GtkLabel,
    GtkListBox,
    GtkProgressBar,
    GtkTreeExpander,
} from "@gtkx/jsx/gtk";
import { act, render, screen } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";

const Choices = ({ role }: { role?: Gtk.AccessibleRole }) => {
    const [first, setFirst] = useState<Gtk.CheckButton | null>(null);

    return (
        <GtkBox>
            <GtkCheckButton name="first" ref={setFirst} accessibleRole={role} />
            <GtkCheckButton name="second" group={first} accessibleRole={role} />
        </GtkBox>
    );
};

const Progress = ({ text }: { text: string }) => <GtkProgressBar fraction={0.75} showText text={text} />;

describe.runIf(future.v3UseGlitter)("the accessible role", () => {
    it("of a check button in a group is the one that the app gives it", async () => {
        await render(<Choices role={Gtk.AccessibleRole.PRESENTATION} />);
        expect(screen.getByName("first")).toHaveRole(Gtk.AccessibleRole.PRESENTATION);
        expect(screen.getByName("second")).toHaveRole(Gtk.AccessibleRole.PRESENTATION);
    });

    it("of an AdwSpinRow is a list item", async () => {
        await render(
            <GtkListBox>
                <AdwSpinRow
                    title="Copies"
                    adjustment={<GtkAdjustment lower={0} upper={9} value={3} stepIncrement={1} />}
                />
            </GtkListBox>,
        );

        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM)).toHaveAccessibleName("Copies");
    });

    it("of an editable label is a text box, also while it is edited", async () => {
        await render(<GtkEditableLabel name="title" text="Shopping" />);
        const label = screen.getByName("title", { as: Gtk.EditableLabel });
        expect(label).toHaveRole(Gtk.AccessibleRole.TEXT_BOX);
        await act(() => label.startEditing());
        expect(label.getRoot()?.getFocus()).toHaveRole(Gtk.AccessibleRole.TEXT_BOX);
    });

    it("of a calendar takes the label that the app gives it", async () => {
        await render(<GtkCalendar name="due" accessibleLabel="Due date" />);
        expect(screen.getByName("due")).toHaveAccessibleName("Due date");
    });
});

describe.runIf(future.v3UseGlitter)("the accessible value of a GtkProgressBar", () => {
    it("is the text that the bar shows", async () => {
        const app = (text: string): ReactNode => <Progress text={text} />;
        const { rerender } = await render(app("2 of 4 files"));
        await rerender(app("3 of 4 files"));

        expect(screen.getByRole(Gtk.AccessibleRole.PROGRESS_BAR)).toHaveAccessibleProperty(
            Gtk.AccessibleProperty.VALUE_TEXT,
            "3 of 4 files",
        );
    });
});

describe.runIf(future.v3UseGlitter)("the accessible level of a GtkTreeExpander", () => {
    it("is the depth of its row, also for a row without children", async () => {
        const names = Gtk.StringList.new(["Fruit", "Vegetables"]);

        const tree = Gtk.TreeListModel.new(names, false, true, (item) =>
            item instanceof Gtk.StringObject && item.getString() === "Fruit" ? Gtk.StringList.new(["Apple"]) : null,
        );

        await render(
            <GtkBox>
                {[0, 1, 2].map((position) => (
                    <GtkTreeExpander key={position} name="row" listRow={tree.getRow(position)}>
                        <GtkLabel label="name" />
                    </GtkTreeExpander>
                ))}
            </GtkBox>,
        );

        const [fruit, apple, vegetables] = screen.getAllByName("row");
        expect(fruit).toHaveAccessibleProperty(Gtk.AccessibleProperty.LEVEL, 1);
        expect(apple).toHaveAccessibleProperty(Gtk.AccessibleProperty.LEVEL, 2);
        expect(vegetables).toHaveAccessibleProperty(Gtk.AccessibleProperty.LEVEL, 1);
    });
});
