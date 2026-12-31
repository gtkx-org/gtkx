import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwEntryRow } from "@gtkx/jsx/adw";
import {
    GtkCheckButton,
    GtkEntry,
    GtkEntryBuffer,
    GtkListBox,
    GtkTextBuffer,
    GtkTextChildAnchor,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

type FieldProps = { text: string };

const INPUT_METHOD = "gtk-im-context-simple";
const START_OF_E_ACUTE = "{Control>}{Shift>}U{/Shift}{/Control}e";
const END_OF_E_ACUTE = "9 ";

const VIEWS: [string, (props: FieldProps) => ReactNode][] = [
    ["the text prop", ({ text }) => <GtkTextView imModule={INPUT_METHOD} buffer={<GtkTextBuffer text={text} />} />],
    ["children", ({ text }) => <GtkTextView imModule={INPUT_METHOD} buffer={<GtkTextBuffer>{text}</GtkTextBuffer>} />],
    [
        "children beside a widget",
        ({ text }) => (
            <GtkTextView
                imModule={INPUT_METHOD}
                buffer={
                    <GtkTextBuffer>
                        {text}
                        <GtkTextChildAnchor>
                            <GtkCheckButton />
                        </GtkTextChildAnchor>
                    </GtkTextBuffer>
                }
            />
        ),
    ],
];

const ENTRIES: [string, (props: FieldProps) => ReactNode][] = [
    ["GtkEntry", ({ text }) => <GtkEntry imModule={INPUT_METHOD} text={text} />],
    ["GtkEntryBuffer", ({ text }) => <GtkEntry imModule={INPUT_METHOD} buffer={<GtkEntryBuffer text={text} />} />],
    [
        "AdwEntryRow",
        ({ text }) => (
            <GtkListBox>
                <AdwEntryRow title="Name" text={text} />
            </GtkListBox>
        ),
    ],
];

const splitAtCursor = (marked: string): { text: string; cursor: number } => ({
    text: marked.replaceAll("|", ""),
    cursor: marked.indexOf("|"),
});

const findEditable = (): Gtk.Text => {
    const field = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX);
    const text = field instanceof Gtk.Editable ? (field.getDelegate() ?? field) : null;

    if (!(text instanceof Gtk.Text)) {
        throw new Error("The field holds no GtkText");
    }

    return text;
};

describe("text being composed", () => {
    describe.each(VIEWS)("in a buffer with %s", (_name, View) => {
        it.each([
            { change: "the next line", from: "caf|\nsecond\n", to: "caf\nsecond!\n", expected: "café|\nsecond!\n" },
            { change: "the line before", from: "one\ncaf|\n", to: "one!\ncaf\n", expected: "one!\ncafé|\n" },
            { change: "the text right after it", from: "caf|1\n", to: "caf2\n", expected: "café|2\n" },
            { change: "both ends of its line", from: "1 caf| 1\n", to: "2 caf 2\n", expected: "2 café| 2\n" },
            { change: "the lines around a blank one", from: "1\n|\n1\n", to: "2\n\n2\n", expected: "2\né|\n2\n" },
        ])("stays while a render changes $change", async ({ from, to, expected }) => {
            const { text, cursor } = splitAtCursor(from);
            const { rerender } = await render(<View text={text} />);
            const view = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.TextView });
            const buffer = view.getBuffer();

            await act(() => {
                view.grabFocus();
                buffer.placeCursor(buffer.getIterAtOffset(cursor));
            });

            await userEvent.keyboard(START_OF_E_ACUTE);
            await rerender(<View text={to} />);
            await userEvent.keyboard(END_OF_E_ACUTE);
            const composed = splitAtCursor(expected);
            expect(buffer.text).toBe(composed.text);
            expect(buffer.cursorPosition).toBe(composed.cursor);
        });
    });

    describe.each(ENTRIES)("in the text of a %s", (_name, Field) => {
        it.each([
            { change: "the text after it", from: "caf| x", to: "caf x!", expected: "café| x!" },
            { change: "the text before it", from: "a caf|", to: "ab caf", expected: "ab café|" },
            { change: "the text on both sides", from: "1 caf| 1", to: "2 caf 2", expected: "2 café| 2" },
            { change: "nothing but adds text at the cursor", from: "caf|", to: "caf!", expected: "café|!" },
        ])("stays while a render changes $change", async ({ from, to, expected }) => {
            const { text, cursor } = splitAtCursor(from);
            const { rerender } = await render(<Field text={text} />);
            const editable = findEditable();

            await act(() => {
                editable.imModule = INPUT_METHOD;
                editable.grabFocusWithoutSelecting();
                editable.setPosition(cursor);
            });

            await userEvent.keyboard(START_OF_E_ACUTE);
            await rerender(<Field text={to} />);
            await userEvent.keyboard(END_OF_E_ACUTE);
            const composed = splitAtCursor(expected);
            expect(editable.text).toBe(composed.text);
            expect(editable.getPosition()).toBe(composed.cursor);
        });
    });
});

describe("the text of an entry", () => {
    it("is cut at the entry's maximum length when a render changes its start", async () => {
        const Field = ({ text }: FieldProps) => <GtkEntry maxLength={6} text={text} />;
        const { rerender } = await render(<Field text="abcdef" />);
        await rerender(<Field text="abXYcdef" />);
        expect(findEditable().text).toBe("abXYcd");
    });
});
