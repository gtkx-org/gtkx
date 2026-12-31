import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwActionRow } from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkButton,
    GtkEntry,
    GtkExpander,
    GtkInscription,
    GtkLabel,
    GtkListBox,
    GtkPasswordEntry,
    GtkSearchEntry,
    GtkTextBuffer,
    GtkTextView,
    type GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { getWidgetText, render, screen, within } from "@gtkx/testing";
import { type ReactNode, useState } from "react";
import { describe, expect, it } from "vitest";

const LabelledField = ({ isInside, isVisible }: { isInside: boolean; isVisible: boolean }): ReactNode => {
    const [target, setTarget] = useState<Gtk.Entry | null>(null);
    const field = <GtkEntry ref={setTarget} name="field" visible={isVisible} />;

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkBox name="scope" orientation={Gtk.Orientation.VERTICAL}>
                <GtkLabel mnemonicWidget={target}>Field</GtkLabel>
                {isInside && field}
            </GtkBox>
            {!isInside && field}
        </GtkBox>
    );
};

class DrawnTextBase extends Gtk.Widget implements Gtk.AccessibleTextImpl {
    vfuncGetContents(start: number, end: number): GLib.Bytes {
        return GLib.Bytes.new(new TextEncoder().encode("Drawn reading".slice(start, end)));
    }
}

const DrawnText = registerClass(DrawnTextBase, {
    typeName: "TestingDrawnText",
    implements: [Gtk.AccessibleText],
    classInit(klass: Gtk.WidgetClass) {
        klass.setAccessibleRole(Gtk.AccessibleRole.LABEL);
    },
});

const DrawnTextElement = createElementComponent<GtkWidgetProps>("TestingDrawnText", DrawnText);

class TerminalBase extends Gtk.Widget implements Gtk.AccessibleTextImpl {
    getText(isSelected: (column: number, row: number) => boolean): string {
        return isSelected(0, 0) ? "Selected output" : "Terminal output";
    }

    vfuncGetContents(start: number, end: number): GLib.Bytes {
        return GLib.Bytes.new(new TextEncoder().encode("Terminal output".slice(start, end)));
    }
}

const Terminal = registerClass(TerminalBase, { typeName: "TestingTerminal", implements: [Gtk.AccessibleText] });
const TerminalElement = createElementComponent<GtkWidgetProps>("TestingTerminal", Terminal);

describe("rendered label text", () => {
    it("reads text that a widget exposes only through its accessible text", async () => {
        await render(
            <GtkBox>
                <DrawnTextElement name="drawn" />
                <GtkTextView name="notes" buffer={<GtkTextBuffer text="Buffered notes" />} />
                <GtkTextView name="empty" />
            </GtkBox>,
        );

        const drawn = screen.getByName("drawn");
        expect(screen.getByText("Drawn reading")).toBe(drawn);
        expect(getWidgetText(drawn)).toBe("Drawn reading");
        expect(drawn).toHaveTextContent("Drawn reading");
        expect(screen.getByName("notes")).toHaveTextContent("Buffered notes");
        expect(getWidgetText(screen.getByName("notes"))).toBe("Buffered notes");
        expect(getWidgetText(screen.getByName("empty"))).toBeNull();
    });

    it("reads text properties and leaves alone a getText method that needs arguments, as a VTE terminal has", async () => {
        await render(<TerminalElement name="terminal" />);
        const terminal = screen.getByName("terminal");
        expect(getWidgetText(terminal)).toBe("Terminal output");
        expect(terminal).toHaveTextContent("Terminal output");
        expect(() => screen.getByText("missing")).toThrow();
    });

    it.each([
        <GtkExpander name="labelled" useMarkup useUnderline label={"<b>_Save __ &amp; close</b>"} />,
        <GtkListBox>
            <AdwActionRow name="labelled" useMarkup useUnderline title={"<b>_Save __ &amp; close</b>"} />
        </GtkListBox>,
    ])("reads rendered text from a widget with its own markup property: %s", async (element) => {
        await render(element);
        const widget = screen.getByName("labelled");
        expect(getWidgetText(widget)).toBe("Save _ & close");
        expect(widget).toHaveTextContent("Save _ & close");
        expect(screen.getByText("Save _ & close")).toHaveTextContent("Save _ & close");
    });

    it.each([
        ["<b>Save &amp; close</b>", "Save & close", false],
        ["<b>_Save __ file</b>", "Save _ file", true],
        ["<span foreground='red'>こんにちは</span>", "こんにちは", false],
    ])("queries visible text from %s", async (markup, visibleText, isUnderlineUsed) => {
        await render(<GtkLabel name="label" useMarkup useUnderline={isUnderlineUsed} label={markup} />);
        const label = screen.getByName("label");
        expect(screen.getByText(visibleText)).toBe(label);
        expect(screen.getByRole(Gtk.AccessibleRole.LABEL, { name: visibleText })).toBe(label);
        expect(getWidgetText(label)).toBe(visibleText);
        expect(label).toHaveTextContent(visibleText);
        expect(label).toHaveAccessibleName(visibleText);
        expect(screen.queryByText(markup)).toBeNull();
    });

    it("preserves literal markup when markup interpretation is disabled", async () => {
        await render(<GtkLabel label="<b>Literal</b>" />);
        expect(screen.getByText("<b>Literal</b>")).toHaveTextContent("<b>Literal</b>");
        expect(screen.queryByText("Literal")).toBeNull();
    });
});

describe("a title that is not valid markup", () => {
    const renderRows = () =>
        render(
            <GtkListBox>
                <AdwActionRow name="invalid" title="R&D" subtitle="Lab" />
                <AdwActionRow title="Sales" />
            </GtkListBox>,
        );

    it("lets a failed query say what it did not find", async () => {
        await renderRows();
        expect(() => screen.getByText("Missing")).toThrow("Missing");
        expect(() => screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Missing" })).toThrow("Missing");
    });

    it("leaves the row without a title, a name or an error", async () => {
        const { container } = await renderRows();
        expect(container).toHaveTextContent("Sales");
        expect(getWidgetText(screen.getByName("invalid"))).toBeNull();
        expect(screen.getByName("invalid")).not.toHaveAccessibleName();
        expect(screen.getByName("invalid")).toHaveTextContent("Lab");
    });

    it("leaves the text that the row still shows when its title becomes invalid", async () => {
        const { rerender } = await render(
            <GtkListBox>
                <AdwActionRow name="renamed" title="Research" />
            </GtkListBox>,
        );

        await rerender(
            <GtkListBox>
                <AdwActionRow name="renamed" title="R&D" />
            </GtkListBox>,
        );

        expect(screen.getByName("renamed")).toHaveTextContent("Research");
    });
});

describe("text an entry or an inscription shows", () => {
    it("leaves an entry's placeholder to ByPlaceholderText", async () => {
        await render(
            <GtkBox>
                <GtkEntry placeholderText="Title" />
                <GtkPasswordEntry placeholderText="Title" />
                <GtkSearchEntry placeholderText="Title" />
                <GtkLabel name="heading" label="Title" />
            </GtkBox>,
        );

        expect(screen.getAllByPlaceholderText("Title")).toHaveLength(3);
        expect(screen.getByText("Title")).toBe(screen.getByName("heading"));
    });

    it("tells the text of a label or an inscription from its accessible label", async () => {
        await render(
            <GtkBox>
                <GtkLabel name="label" label="7" accessibleLabel="7 overdue cards" />
                <GtkInscription name="text" text="7" accessibleLabel="7 overdue cards" />
                <GtkInscription name="markup" markup="<b>7</b>" accessibleLabel="7 overdue cards" />
            </GtkBox>,
        );

        const shown = [screen.getByName("label"), screen.getByName("text"), screen.getByName("markup")];
        expect(screen.getAllByText("7")).toEqual(shown);
        expect(screen.queryAllByLabelText("7 overdue cards")).toEqual(shown);
        expect(screen.queryAllByText("7 overdue cards")).toEqual([]);
        expect(screen.queryAllByLabelText("7")).toEqual([]);
    });

    it("finds a label or an inscription by its text, whatever its role is", async () => {
        await render(
            <GtkBox>
                <GtkLabel name="label" accessibleRole={Gtk.AccessibleRole.HEADING} label="Chapter" />
                <GtkInscription name="text" accessibleRole={Gtk.AccessibleRole.HEADING} text="Chapter" />
                <GtkInscription name="markup" accessibleRole={Gtk.AccessibleRole.HEADING} markup="<b>Chapter</b>" />
            </GtkBox>,
        );

        const shown = [screen.getByName("label"), screen.getByName("text"), screen.getByName("markup")];
        expect(screen.getAllByText("Chapter")).toEqual(shown);
        expect(screen.queryAllByLabelText("Chapter")).toEqual([]);
        expect(shown[1]).not.toBeEmptyWidget();
    });

    it("names a button from the accessible label of the inscription it contains", async () => {
        await render(
            <GtkButton>
                <GtkInscription text="7" accessibleLabel="7 overdue cards" />
            </GtkButton>,
        );

        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON)).toHaveAccessibleName("7 overdue cards");
    });
});

describe("mnemonic query scope", () => {
    it("keeps a mnemonic target outside the container out of scoped queries", async () => {
        await render(<LabelledField isInside={false} isVisible />);
        expect(screen.getByLabelText("Field")).toBe(screen.getByName("field"));
        expect(within(screen.getByName("scope")).queryByLabelText("Field")).toBeNull();
    });

    it("matches a mnemonic target only after it becomes mapped", async () => {
        const { rerender } = await render(<LabelledField isInside isVisible={false} />);
        expect(screen.queryByLabelText("Field")).toBeNull();
        await rerender(<LabelledField isInside isVisible />);
        expect(within(screen.getByName("scope")).getByLabelText("Field")).toBe(screen.getByName("field"));
    });
});
