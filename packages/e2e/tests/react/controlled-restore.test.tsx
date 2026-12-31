import type * as Adw from "@gtkx/gi/adw";
/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { AdwEntryRow, AdwTabOverview, AdwTabPage, AdwTabView } from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkCalendar,
    GtkCheckButton,
    GtkColorDialog,
    GtkColorDialogButton,
    GtkDropDown,
    GtkEntry,
    GtkEntryBuffer,
    GtkExpander,
    GtkFontDialogButton,
    GtkLabel,
    GtkListBox,
    GtkNotebook,
    GtkNotebookPage,
    GtkScale,
    GtkScrolledWindow,
    GtkSearchEntry,
    GtkSpinButton,
    GtkStringList,
    GtkSwitch,
    GtkTextBuffer,
    GtkTextChildAnchor,
    GtkTextTag,
    GtkTextView,
    GtkToggleButton,
} from "@gtkx/jsx/gtk";
import { GtkSourceBuffer, GtkSourceView } from "@gtkx/jsx/gtksource";
import { flushSync } from "@gtkx/react";
import { act, render, screen, type TypeOptions, userEvent, waitFor, within } from "@gtkx/testing";
import { createRef, startTransition, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { getBufferText } from "../helpers/buffer-text.js";
import { countPaintables, lookupIconPaintable } from "../helpers/icon-paintable.js";

type Answer<V> = (proposed: V, current: V | undefined) => V | undefined;
type FieldProps<V> = { value: V | undefined; onUserChange: (proposed: V) => void };

type ControlledCase<V> = {
    name: string;
    initial: V;
    changed: V;
    field: (props: FieldProps<V>) => ReactNode;
    change: () => Promise<void>;
    read: () => V;
};

type FlushingField = {
    name: string;
    field: (value: number, onUserChange: (proposed: number) => void) => ReactNode;
    change: () => Promise<void>;
};

type ScrolledLinesProps = { value: number; count?: number; height?: number };

type TypedField = ControlledCase<boolean | number | string> & { widget: () => Gtk.Widget; cursor: () => number };

const LATE_UPDATES: { when: string; defer: (update: () => void) => void }[] = [
    { when: "inside startTransition", defer: startTransition },
    { when: "after an await", defer: (update) => void Promise.resolve().then(update) },
    { when: "from a timer", defer: (update) => void setTimeout(update, 5) },
];

const STRINGS = ["Red", "Green", "Blue"];
const TABS = ["First", "Second", "Third"];
const UNDO = "{Control>}z{/Control}";
const REDO = "{Control>}y{/Control}";
const entryRef = createRef<Gtk.Entry>();
const scrollerRef = createRef<Gtk.ScrolledWindow>();
const entryRowRef = createRef<Adw.EntryRow>();
const checkRef = createRef<Gtk.CheckButton>();
const toggleRef = createRef<Gtk.ToggleButton>();
const switchRef = createRef<Gtk.Switch>();
const spinRef = createRef<Gtk.SpinButton>();
const scaleRef = createRef<Gtk.Scale>();
const dropDownRef = createRef<Gtk.DropDown>();
const expanderRef = createRef<Gtk.Expander>();
const notebookRef = createRef<Gtk.Notebook>();
const textViewRef = createRef<Gtk.TextView>();
const calendarRef = createRef<Gtk.Calendar>();
const colorButtonRef = createRef<Gtk.ColorDialogButton>();
const fontButtonRef = createRef<Gtk.FontDialogButton>();
const DATES = new Map([20, 24].map((day) => [day, GLib.DateTime.newLocal(2026, 12, day, 0, 0, 0) ?? undefined]));

const COLORS = new Map([
    ["rgb(255,0,0)", new Gdk.RGBA({ red: 1, green: 0, blue: 0, alpha: 1 })],
    ["rgb(51,209,122)", new Gdk.RGBA({ red: 51 / 255, green: 209 / 255, blue: 122 / 255, alpha: 1 })],
]);

const FONTS = new Map(["Sans 12", "Serif 20"].map((name) => [name, Pango.FontDescription.fromString(name)]));
const LANGUAGES = new Map(["en", "de"].map((name) => [name, Pango.Language.fromString(name) ?? undefined]));

const EDITABLE_FIELDS: [string, (text: string) => ReactNode][] = [
    ["GtkEntry", (text) => <GtkEntry accessibleLabel="Name" text={text} />],
    ["GtkEntryBuffer", (text) => <GtkEntry accessibleLabel="Name" buffer={<GtkEntryBuffer text={text} />} />],
    ["GtkSearchEntry", (text) => <GtkSearchEntry accessibleLabel="Name" text={text} />],
    [
        "AdwEntryRow",
        (text) => (
            <GtkListBox>
                <AdwEntryRow title="Name" text={text} />
            </GtkListBox>
        ),
    ],
];

const ENTRY_TEXT: ControlledCase<boolean | number | string> = {
    name: "GtkEntry text",
    initial: "ab",
    changed: "abx",
    field: ({ value, onUserChange }) => (
        <GtkEntry ref={entryRef} text={value as string} onChanged={(entry) => onUserChange(entry.getText())} />
    ),
    change: () => userEvent.type(mounted(entryRef), "x"),
    read: () => mounted(entryRef).getText(),
};

const ENTRY_BUFFER_TEXT: ControlledCase<boolean | number | string> = {
    name: "GtkEntryBuffer text",
    initial: "ab",
    changed: "abx",
    field: ({ value, onUserChange }) => (
        <GtkEntry
            ref={entryRef}
            buffer={<GtkEntryBuffer text={value as string} />}
            onChanged={(entry) => onUserChange(entry.getText())}
        />
    ),
    change: () => userEvent.type(mounted(entryRef), "x"),
    read: () => mounted(entryRef).getText(),
};

const REFUSED_KEYS = [
    { key: "e", from: "caf| Refused: 0", to: "caf| Refused: 1" },
    { key: "r", from: "caf| Refused: 0", to: "caf| Refused: 1" },
    { key: " ", from: "caf| Refused: 0", to: "caf| Refused: 1" },
    { key: "f", from: "ca|f Refused: 0", to: "ca|f Refused: 1" },
];

const REFUSED_BUFFER_KEYS = [
    { key: "e", from: "caf|\nRefused: 0", to: "caf|\nRefused: 1" },
    { key: "{Enter}", from: "caf|\nRefused: 0", to: "caf|\nRefused: 1" },
    { key: "{Enter}", from: "caf|\n\nRefused: 0", to: "caf|\n\nRefused: 1" },
    { key: "e", from: `caf|\n${"long ".repeat(500)}\nRefused: 0`, to: `caf|\n${"long ".repeat(500)}\nRefused: 1` },
];

const accept = <V,>(proposed: V): V => proposed;
const keep = <V,>(_proposed: V, current: V | undefined): V | undefined => current;
const ignoreChange = (): void => undefined;
const upperCase = (proposed: unknown): string => String(proposed).toUpperCase();
const digitsOnly = (proposed: unknown): string => String(proposed).replaceAll(/\D/g, "");

const phoneNumber = (proposed: unknown): string => {
    const digits = digitsOnly(proposed);

    return digits.length > 3 ? `${digits.slice(0, 3)}-${digits.slice(3)}` : digits;
};

const shortcodes = (proposed: unknown): string => String(proposed).replaceAll(":x:", "✗");
const cardNumber = (proposed: unknown): string => digitsOnly(proposed).replaceAll(/(\d{4})(?=\d)/g, "$1 ");
const nationalNumber = (proposed: unknown): string => digitsOnly(proposed).replace(/^(\d{3})(\d{3})(?=\d)/, "($1) $2-");

const licenseKey = (proposed: unknown): string =>
    upperCase(proposed)
        .replaceAll(/[^A-Z\d]/g, "")
        .replaceAll(/(.{4})(?=.)/g, "$1-");

const amount = (proposed: unknown): string => {
    const [whole = "", ...decimals] = String(proposed).replaceAll(",", "").split(".");

    return [whole.replaceAll(/\B(?=(\d{3})+$)/g, ","), ...decimals].join(".");
};

const REGROUPED_TEXTS = [
    { from: "12|34 5678", typed: "3456", to: "1234 56|34 5678", format: cardNumber },
    { from: "1234| 5678", typed: "5566", to: "1234 5566| 5678", format: cardNumber },
    { from: "(555|) 123-45", typed: "98", to: "(555) 98|1-2345", format: nationalNumber },
    { from: "AB12|-CD34", typed: "xy", to: "AB12-XY|CD-34", format: licenseKey },
    { from: "1,2|34,567", typed: ".5", to: "12.5|34567", format: amount },
];

const countRefusal: Answer<boolean | number | string> = (_proposed, current) =>
    String(current).replace(/\d+$/, (count) => String(Number(count) + 1));

const mounted = <T,>(ref: { current: T | null }): T => {
    if (ref.current === null) {
        throw new Error("The element was not mounted");
    }

    return ref.current;
};

const pickGreen = async (): Promise<void> => {
    await userEvent.click(within(mounted(colorButtonRef)).getByRole(Gtk.AccessibleRole.BUTTON));
    const dialog = await screen.findByRole(Gtk.AccessibleRole.DIALOG, { name: "Pick a color" });
    await userEvent.keyboard(within(dialog).getByRole(Gtk.AccessibleRole.RADIO, { name: "Green" }), "{Space}");
    await userEvent.click(within(dialog).getByRole(Gtk.AccessibleRole.BUTTON, { name: "Select" }));

    await waitFor(() => {
        expect(screen.queryByRole(Gtk.AccessibleRole.DIALOG, { name: "Pick a color" })).toBeNull();
    });
};

const viewText = (): string => mounted(textViewRef).getBuffer().text;
const viewCursor = (): number => mounted(textViewRef).getBuffer().cursorPosition;

const fieldText = (): Gtk.Text => {
    const field =
        screen.queryByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" }) ??
        screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX, { name: "Name" });

    const text = field instanceof Gtk.Editable ? (field.getDelegate() ?? field) : null;

    if (!(text instanceof Gtk.Text)) {
        throw new Error("The field holds no GtkText");
    }

    return text;
};

const watchTextReads = (): (() => number) => {
    const spies = [
        vi.spyOn(Gtk.TextBuffer.prototype, "text", "get"),
        vi.spyOn(Gtk.TextBuffer.prototype, "getText"),
        vi.spyOn(Gtk.TextBuffer.prototype, "getSlice"),
    ];

    onTestFinished(() => {
        for (const spy of spies) {
            spy.mockRestore();
        }
    });

    return () => {
        const count = spies.reduce((total, spy) => total + spy.mock.calls.length, 0);

        for (const spy of spies) {
            spy.mockClear();
        }

        return count;
    };
};

const BUFFER_TEXT: ControlledCase<boolean | number | string> = {
    name: "GtkTextBuffer text",
    initial: "ab",
    changed: "abx",
    field: ({ value, onUserChange }) => (
        <GtkTextView
            ref={textViewRef}
            buffer={<GtkTextBuffer text={value as string} onChanged={(buffer) => onUserChange(buffer.text)} />}
        />
    ),
    change: () => userEvent.type(mounted(textViewRef), "x"),
    read: viewText,
};

const BUFFER_CHILDREN: ControlledCase<boolean | number | string> = {
    ...BUFFER_TEXT,
    name: "GtkTextBuffer children",
    field: ({ value, onUserChange }) => (
        <GtkTextView
            ref={textViewRef}
            buffer={
                <GtkTextBuffer onChanged={(buffer) => onUserChange(buffer.text)}>
                    <GtkTextTag weight={Pango.Weight.BOLD}>{value}</GtkTextTag>
                </GtkTextBuffer>
            }
        />
    ),
};

const SOURCE_BUFFER_TEXT: ControlledCase<boolean | number | string> = {
    ...BUFFER_TEXT,
    name: "GtkSourceBuffer text",
    field: ({ value, onUserChange }) => (
        <GtkSourceView
            ref={(view) => {
                textViewRef.current = view;
            }}
            buffer={<GtkSourceBuffer text={value as string} onChanged={(buffer) => onUserChange(buffer.text)} />}
        />
    ),
};

const WHOLE_BUFFER_TEXT: ControlledCase<boolean | number | string> = {
    ...BUFFER_TEXT,
    name: "GtkTextBuffer text with what its tags hide",
    field: ({ value, onUserChange }) => (
        <GtkTextView
            ref={textViewRef}
            buffer={
                <GtkTextBuffer text={value as string} onChanged={(buffer) => onUserChange(getBufferText(buffer))} />
            }
        />
    ),
};

const TYPED_FIELDS: TypedField[] = [
    { ...ENTRY_TEXT, widget: () => mounted(entryRef), cursor: () => mounted(entryRef).getPosition() },
    { ...ENTRY_BUFFER_TEXT, widget: () => mounted(entryRef), cursor: () => mounted(entryRef).getPosition() },
    {
        ...ENTRY_TEXT,
        name: "AdwEntryRow text",
        field: ({ value, onUserChange }) => (
            <GtkListBox>
                <AdwEntryRow
                    ref={entryRowRef}
                    title="Name"
                    text={value as string}
                    onChanged={(row) => onUserChange(row.getText())}
                />
            </GtkListBox>
        ),
        read: () => mounted(entryRowRef).getText(),
        widget: () => mounted(entryRowRef),
        cursor: () => mounted(entryRowRef).getPosition(),
    },
    { ...BUFFER_TEXT, widget: () => mounted(textViewRef), cursor: viewCursor },
    { ...BUFFER_CHILDREN, widget: () => mounted(textViewRef), cursor: viewCursor },
];

const CASES: ControlledCase<boolean | number | string>[] = [
    ENTRY_TEXT,
    BUFFER_TEXT,
    {
        name: "GtkCheckButton active",
        initial: false,
        changed: true,
        field: ({ value, onUserChange }) => (
            <GtkCheckButton
                ref={checkRef}
                label="Check"
                active={value as boolean}
                onToggled={(button) => onUserChange(button.getActive())}
            />
        ),
        change: () => userEvent.click(mounted(checkRef)),
        read: () => mounted(checkRef).getActive(),
    },
    {
        name: "GtkToggleButton active",
        initial: false,
        changed: true,
        field: ({ value, onUserChange }) => (
            <GtkToggleButton
                ref={toggleRef}
                label="Toggle"
                active={value as boolean}
                onToggled={(button) => onUserChange(button.getActive())}
            />
        ),
        change: () => userEvent.click(mounted(toggleRef)),
        read: () => mounted(toggleRef).getActive(),
    },
    {
        name: "GtkSwitch active",
        initial: false,
        changed: true,
        field: ({ value, onUserChange }) => (
            <GtkSwitch ref={switchRef} active={value as boolean} onNotifyActive={onUserChange} />
        ),
        change: () => userEvent.click(mounted(switchRef)),
        read: () => mounted(switchRef).getActive(),
    },
    {
        name: "GtkSpinButton value",
        initial: 5,
        changed: 6,
        field: ({ value, onUserChange }) => (
            <GtkSpinButton
                ref={spinRef}
                adjustment={<GtkAdjustment lower={0} upper={10} stepIncrement={1} />}
                value={value as number}
                onValueChanged={(spin) => onUserChange(spin.getValue())}
            />
        ),
        change: () => userEvent.keyboard(mounted(spinRef), "{ArrowUp}"),
        read: () => mounted(spinRef).getValue(),
    },
    {
        name: "GtkAdjustment value of a GtkScale",
        initial: 20,
        changed: 70,
        field: ({ value, onUserChange }) => (
            <GtkScale
                ref={scaleRef}
                adjustment={
                    <GtkAdjustment
                        lower={0}
                        upper={100}
                        value={value as number}
                        onValueChanged={(adjustment) => onUserChange(adjustment.getValue())}
                    />
                }
            />
        ),
        change: () => userEvent.slide(mounted(scaleRef), 70),
        read: () => mounted(scaleRef).getValue(),
    },
    {
        name: "GtkDropDown selected",
        initial: 0,
        changed: 2,
        field: ({ value, onUserChange }) => (
            <GtkDropDown
                ref={dropDownRef}
                model={<GtkStringList strings={STRINGS} />}
                selected={value as number}
                onNotifySelected={onUserChange}
            />
        ),
        change: () => userEvent.selectOptions(mounted(dropDownRef), 2),
        read: () => mounted(dropDownRef).getSelected(),
    },
    {
        name: "GtkExpander expanded",
        initial: false,
        changed: true,
        field: ({ value, onUserChange }) => (
            <GtkExpander ref={expanderRef} label="More" expanded={value as boolean} onNotifyExpanded={onUserChange}>
                <GtkLabel>Details</GtkLabel>
            </GtkExpander>
        ),
        change: () => userEvent.click(mounted(expanderRef)),
        read: () => mounted(expanderRef).getExpanded(),
    },
    {
        name: "GtkNotebook page",
        initial: 0,
        changed: 2,
        field: ({ value, onUserChange }) => (
            <GtkNotebook ref={notebookRef} page={value as number} onSwitchPage={(_page, index) => onUserChange(index)}>
                {TABS.map((tab) => (
                    <GtkNotebookPage key={tab} tabLabel={tab}>
                        <GtkLabel>{`${tab} page`}</GtkLabel>
                    </GtkNotebookPage>
                ))}
            </GtkNotebook>
        ),
        change: () => userEvent.click(screen.getByText("Third")),
        read: () => mounted(notebookRef).getCurrentPage(),
    },
    {
        name: "GtkCalendar date",
        initial: 24,
        changed: 20,
        field: ({ value, onUserChange }) => (
            <GtkCalendar
                ref={calendarRef}
                date={DATES.get(value as number)}
                onNotifyDate={() => onUserChange(mounted(calendarRef).getDate().getDayOfMonth())}
            />
        ),
        change: () => userEvent.click(within(mounted(calendarRef)).getByText("20")),
        read: () => mounted(calendarRef).getDate().getDayOfMonth(),
    },
    {
        name: "GtkColorDialogButton rgba",
        initial: "rgb(255,0,0)",
        changed: "rgb(51,209,122)",
        field: ({ value, onUserChange }) => (
            <GtkColorDialogButton
                ref={colorButtonRef}
                dialog={<GtkColorDialog title="Pick a color" />}
                rgba={COLORS.get(value as string)}
                onNotifyRgba={() => onUserChange(mounted(colorButtonRef).getRgba().toString())}
            />
        ),
        change: pickGreen,
        read: () => mounted(colorButtonRef).getRgba().toString(),
    },
    {
        name: "GtkFontDialogButton fontDesc",
        initial: "Sans 12",
        changed: "Serif 20",
        field: ({ value, onUserChange }) => (
            <GtkFontDialogButton
                ref={fontButtonRef}
                fontDesc={FONTS.get(value as string)}
                onNotifyFontDesc={(fontDesc) => onUserChange(fontDesc?.toString() ?? "")}
            />
        ),
        change: async () => {
            await act(() => {
                mounted(fontButtonRef).setFontDesc(Pango.FontDescription.fromString("Serif 20"));
            });
        },
        read: () => mounted(fontButtonRef).getFontDesc()?.toString() ?? "",
    },
    {
        name: "GtkFontDialogButton fontFeatures",
        initial: "tnum",
        changed: "smcp",
        field: ({ value, onUserChange }) => (
            <GtkFontDialogButton
                ref={fontButtonRef}
                fontFeatures={value as string}
                onNotifyFontFeatures={(features) => onUserChange(features ?? "")}
            />
        ),
        change: async () => {
            await act(() => {
                mounted(fontButtonRef).setFontFeatures("smcp");
            });
        },
        read: () => mounted(fontButtonRef).getFontFeatures() ?? "",
    },
    {
        name: "GtkFontDialogButton language",
        initial: "en",
        changed: "de",
        field: ({ value, onUserChange }) => (
            <GtkFontDialogButton
                ref={fontButtonRef}
                language={LANGUAGES.get(value as string)}
                onNotifyLanguage={(language) => onUserChange(language?.toString() ?? "")}
            />
        ),
        change: async () => {
            await act(() => {
                mounted(fontButtonRef).setLanguage(Pango.Language.fromString("de"));
            });
        },
        read: () => mounted(fontButtonRef).getLanguage()?.toString() ?? "",
    },
];

const raiseSpinButton = () => userEvent.keyboard(screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON), "{ArrowUp}");

const FLUSHING_FIELDS: FlushingField[] = [
    {
        name: "onNotifyValue of a GtkSpinButton",
        field: (value, onUserChange) => (
            <GtkSpinButton
                adjustment={<GtkAdjustment upper={10} stepIncrement={1} />}
                value={value}
                onNotifyValue={onUserChange}
            />
        ),
        change: raiseSpinButton,
    },
    {
        name: "onValueChanged of a GtkSpinButton",
        field: (value, onUserChange) => (
            <GtkSpinButton
                adjustment={<GtkAdjustment upper={10} stepIncrement={1} />}
                value={value}
                onValueChanged={(spin) => onUserChange(spin.getValue())}
            />
        ),
        change: raiseSpinButton,
    },
    {
        name: "onValueChanged of a GtkScale",
        field: (value, onUserChange) => (
            <GtkScale
                adjustment={<GtkAdjustment upper={10} value={value} />}
                onValueChanged={(scale) => onUserChange(scale.getValue())}
            />
        ),
        change: () => userEvent.slide(screen.getByRole(Gtk.AccessibleRole.SLIDER), 6),
    },
];

const hideTextFrom = async (offset: number): Promise<Gtk.TextBuffer> => {
    const buffer = mounted(textViewRef).getBuffer();
    const tag = new Gtk.TextTag({ invisible: true });

    await act(() => {
        buffer.getTagTable().add(tag);
        buffer.applyTag(tag, buffer.getIterAtOffset(offset), buffer.getEndIter());
    });

    return buffer;
};

const renderField = async <V,>(
    testCase: ControlledCase<V>,
    initial: V | undefined,
    answer: Answer<V> | null,
    defer: (update: () => void) => void = (update) => {
        update();
    },
) => {
    const Field = testCase.field;

    const Harness = (): ReactNode => {
        const [state, setState] = useState({ value: initial });

        const onUserChange = (proposed: V): void => {
            if (answer !== null) {
                defer(() => {
                    setState({ value: answer(proposed, state.value) });
                });
            }
        };

        return <Field value={state.value} onUserChange={onUserChange} />;
    };

    await render(<Harness />);
};

const changeField = async <V,>(testCase: ControlledCase<V>, initial: V | undefined, answer: Answer<V> | null) => {
    await renderField(testCase, initial, answer);
    await testCase.change();

    return testCase.read();
};

const renderFlushing = async <V,>(
    field: (value: V, onUserChange: (proposed: V) => void) => ReactNode,
    initial: V,
    answer: (proposed: V, setValue: (value: V) => void, commitOther: () => void) => void,
): Promise<V[]> => {
    const proposals: V[] = [];

    const Harness = (): ReactNode => {
        const [value, setValue] = useState(initial);
        const [, setCount] = useState(0);

        return field(value, (proposed) => {
            proposals.push(proposed);

            if (proposals.length <= 5) {
                answer(proposed, setValue, () => {
                    flushSync(() => {
                        setCount(proposals.length);
                    });
                });
            }
        });
    };

    await render(<Harness />);

    return proposals;
};

const typeIntoEntry = async (text: string, options?: TypeOptions): Promise<Gtk.Entry> => {
    await userEvent.type(mounted(entryRef), text, options);

    return mounted(entryRef);
};

const withoutCursor = (marked: string): string => marked.replaceAll("|", "");

const markedText = ({ read, cursor }: TypedField): string => {
    const text = String(read());

    return `${text.slice(0, cursor())}|${text.slice(cursor())}`;
};

const typeSlowly = async (
    field: TypedField,
    marked: string,
    text: string,
    format: (text: unknown) => string,
): Promise<void> => {
    await userEvent.type(field.widget(), "", { initialSelectionStart: marked.indexOf("|") });

    for (const char of text) {
        const before = field.read();
        await userEvent.type(field.widget(), char, { shouldFocus: false });

        await waitFor(() => {
            expect(field.read()).not.toBe(before);
            expect(field.read()).toBe(format(field.read()));
        });
    }
};

const Toggle = ({ active }: { active?: boolean }): ReactNode => (
    <GtkCheckButton ref={checkRef} label="Check" active={active} />
);

const renderBufferedEntry = async (): Promise<{ changes: string[]; writeBuffer: (text: string) => Promise<void> }> => {
    const changes: string[] = [];
    const writes: ((text: string) => void)[] = [];

    const BufferSource = (): ReactNode => {
        const [text, setText] = useState("one");
        writes.push(setText);

        return <GtkEntryBuffer text={text} />;
    };

    await render(
        <GtkEntry
            ref={entryRef}
            text="fixed"
            buffer={<BufferSource />}
            onChanged={(entry) => changes.push(entry.getText())}
        />,
    );

    return {
        changes,
        writeBuffer: async (text) => {
            await act(() => writes.at(-1)?.(text));
        },
    };
};

const pressWhile = async (key: string, canPress: () => boolean): Promise<string[]> => {
    const texts: string[] = [];

    while (canPress() && texts.length < 10) {
        await userEvent.keyboard(mounted(textViewRef), key);
        texts.push(viewText());
    }

    return texts;
};

const undoAll = () => pressWhile(UNDO, () => mounted(textViewRef).getBuffer().canUndo);
const redoAll = () => pressWhile(REDO, () => mounted(textViewRef).getBuffer().canRedo);

const renderEditor = async (): Promise<(text: string) => Promise<void>> => {
    const writes: ((text: string) => void)[] = [];

    const Editor = (): ReactNode => {
        const [text, setText] = useState("");
        writes.push(setText);

        return (
            <GtkTextView
                ref={textViewRef}
                buffer={<GtkTextBuffer text={text} onChanged={(buffer) => setText(buffer.text)} />}
            />
        );
    };

    await render(<Editor />);

    return async (text) => {
        await act(() => writes.at(-1)?.(text));
    };
};

const ScrolledLines = ({ value, count = 100, height = 300 }: ScrolledLinesProps): ReactNode => (
    <GtkScrolledWindow
        ref={scrollerRef}
        valign={Gtk.Align.START}
        minContentHeight={height}
        maxContentHeight={height}
        vadjustment={<GtkAdjustment value={value} />}
    >
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            {Array.from({ length: count }, (_, index) => (
                <GtkLabel key={index} label={`Line ${index}`} heightRequest={30} />
            ))}
        </GtkBox>
    </GtkScrolledWindow>
);

const expectScrolledTo = async (position: number): Promise<void> => {
    await waitFor(() => {
        expect(mounted(scrollerRef).getVadjustment().getValue()).toBe(position);
    });
};

const ControlledTabOverview = ({ overviewRef }: { overviewRef: (overview: Adw.TabOverview | null) => void }) => {
    const [isOpen, setIsOpen] = useState(true);
    const [view, setView] = useState<Adw.TabView | null>(null);

    return (
        <AdwTabOverview
            ref={overviewRef}
            view={view}
            open={isOpen}
            enableNewTab
            onNotifyOpen={setIsOpen}
            onCreateTab={() => view?.append(new Gtk.Label())}
        >
            <AdwTabView ref={setView}>
                <AdwTabPage title="First">
                    <GtkLabel>First page</GtkLabel>
                </AdwTabPage>
            </AdwTabView>
        </AdwTabOverview>
    );
};

describe("controlled props", () => {
    it("closes a tab overview once when its New Tab button adds a page", async () => {
        const changes: boolean[] = [];

        await render(
            <ControlledTabOverview
                overviewRef={(overview) => {
                    overview?.connect("notify::open", () => changes.push(overview.getOpen()));
                }}
            />,
        );

        changes.length = 0;
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "New Tab" }));
        expect(changes).toEqual([false]);
    });

    it("restores the rendered value after a slot receives a new object", async () => {
        const swaps: (() => void)[] = [];

        const AdjustmentSource = (): ReactNode => {
            const [generation, setGeneration] = useState(0);
            swaps.push(() => setGeneration(generation + 1));

            return <GtkAdjustment key={generation} lower={0} upper={10} stepIncrement={1} />;
        };

        await render(<GtkSpinButton ref={spinRef} value={5} adjustment={<AdjustmentSource />} />);
        await act(() => swaps.at(-1)?.());
        expect(mounted(spinRef).getValue()).toBe(5);
    });

    describe.each(CASES)("$name", (testCase) => {
        it("writes a new rendered value", async () => {
            const Field = testCase.field;
            const { rerender } = await render(<Field value={testCase.initial} onUserChange={ignoreChange} />);
            await rerender(<Field value={testCase.changed} onUserChange={ignoreChange} />);
            expect(testCase.read()).toBe(testCase.changed);
        });

        it("keeps the change when the handler renders it", async () => {
            expect(await changeField(testCase, testCase.initial, accept)).toBe(testCase.changed);
        });

        it("reports a change once to a handler that flushes other state first", async () => {
            const proposals = await renderFlushing(
                (value, onUserChange) => testCase.field({ value, onUserChange }),
                testCase.initial,
                (proposed, setValue, commitOther) => {
                    commitOther();
                    setValue(proposed);
                },
            );

            await testCase.change();
            expect(proposals).toEqual([testCase.changed]);
            expect(testCase.read()).toBe(testCase.changed);
        });

        it("leaves the value to the widget when the prop is undefined", async () => {
            await renderField(testCase, undefined, keep);
            const before = testCase.read();
            await testCase.change();
            expect(testCase.read()).not.toBe(before);
        });
    });

    it.each(FLUSHING_FIELDS)("reports a change once to $name that flushes another value", async (testCase) => {
        const proposals = await renderFlushing(testCase.field, 5, (proposed, setValue) => {
            flushSync(() => {
                setValue(proposed + 1);
            });
        });

        await testCase.change();
        expect(proposals).toEqual([6]);
    });

    describe.each([ENTRY_TEXT, ENTRY_BUFFER_TEXT])("GtkEntry cursor across a write of $name", (testCase) => {
        it("stays after the text a handler transforms", async () => {
            await renderField(testCase, "ab", upperCase);
            const entry = await typeIntoEntry("xy");
            expect(entry.getText()).toBe("ABXY");
            expect(entry.getPosition()).toBe(4);
        });

        it("stays within the text a handler filters", async () => {
            await renderField(testCase, "", digitsOnly);
            const entry = await typeIntoEntry("1a2");
            expect(entry.getText()).toBe("12");
            expect(entry.getPosition()).toBe(2);
        });

        it("stays after the typed text when a handler inserts text before it", async () => {
            await renderField(testCase, "", phoneNumber);
            const entry = await typeIntoEntry("12345");
            expect(entry.getText()).toBe("123-45");
            expect(entry.getPosition()).toBe(6);
        });

        it("stays where the user typed when the handler renders the typed text", async () => {
            await renderField(testCase, "ac", accept);
            const entry = await typeIntoEntry("b", { initialSelectionStart: 1 });
            expect(entry.getText()).toBe("abc");
            expect(entry.getPosition()).toBe(2);
        });

        it("keeps a selection and its direction when the app renders new text", async () => {
            const Field = testCase.field;
            const { rerender } = await render(<Field value="hello world" onUserChange={ignoreChange} />);
            mounted(entryRef).selectRegion(5, 0);
            await rerender(<Field value="HELLO WORLD" onUserChange={ignoreChange} />);
            expect(mounted(entryRef).cursorPosition).toBe(0);
            expect(mounted(entryRef).selectionBound).toBe(5);
        });
    });

    describe.each(TYPED_FIELDS)("$name cursor", (field) => {
        it.each(REGROUPED_TEXTS)("stays after $typed typed at $from when a handler regroups the text", async (text) => {
            await renderField(field, withoutCursor(text.from), text.format);
            await userEvent.type(field.widget(), text.typed, { initialSelectionStart: text.from.indexOf("|") });
            expect(markedText(field)).toBe(text.to);
        });

        it.each(REFUSED_KEYS)("stays at $from when a handler refuses $key and changes later text", async (refused) => {
            await renderField(field, withoutCursor(refused.from), countRefusal);
            await userEvent.type(field.widget(), refused.key, { initialSelectionStart: refused.from.indexOf("|") });
            expect(markedText(field)).toBe(refused.to);
        });

        it("stays when a render refuses a key the handler ignored and changes later text", async () => {
            const Field = field.field;
            const { rerender } = await render(<Field value="caf second" onUserChange={ignoreChange} />);
            await userEvent.type(field.widget(), "e", { initialSelectionStart: 3 });
            await rerender(<Field value="caf second!" onUserChange={ignoreChange} />);
            expect(markedText(field)).toBe("caf| second!");
        });

        it.each(LATE_UPDATES)("stays after the text typed when a handler updates it $when", async ({ defer }) => {
            await renderField(field, "", accept, defer);
            await typeSlowly(field, "|", "abcd", String);
            expect(markedText(field)).toBe("abcd|");
        });

        it.each(LATE_UPDATES)("stays after the text typed when a handler regroups it $when", async ({ defer }) => {
            await renderField(field, "1234 5678", cardNumber, defer);
            await typeSlowly(field, "1234| 5678", "5566", cardNumber);
            expect(markedText(field)).toBe("1234 5566| 5678");
        });
    });

    describe.each(EDITABLE_FIELDS)("%s selection across a write", (_name, field) => {
        it.each([
            { cursor: 4, bound: 1 },
            { cursor: 1, bound: 4 },
        ])("keeps the cursor at $cursor and the selection bound at $bound", async (selection) => {
            const { rerender } = await render(field("grace"));
            const text = fieldText();
            text.grabFocusWithoutSelecting();
            text.selectRegion(selection.bound, selection.cursor);
            await rerender(field("grace hopper"));
            expect({ cursor: text.cursorPosition, bound: text.selectionBound }).toEqual(selection);
        });

        it("keeps the cursor after its text when a line break moves", async () => {
            const { rerender } = await render(field("ab\n\ncd"));
            const text = fieldText();
            text.setPosition(2);
            await rerender(field("\nab cd"));
            expect(text.cursorPosition).toBe(3);
        });
    });

    describe("cursor handlers across a write", () => {
        it("hear only where a write leaves an editable's cursor", async () => {
            const positions: number[] = [];

            const Field = ({ text }: { text: string }): ReactNode => (
                <GtkEntry
                    ref={entryRef}
                    text={text}
                    onNotifyCursorPosition={(position) => {
                        positions.push(position);
                    }}
                />
            );

            const { rerender } = await render(<Field text="hello world" />);

            await act(() => {
                mounted(entryRef).setPosition(5);
            });

            positions.length = 0;
            await rerender(<Field text="hello world!" />);
            await rerender(<Field text="hi" />);
            expect(positions).toEqual([2]);
        });

        it("hear only where a write leaves a text buffer's cursor", async () => {
            const offsets: number[] = [];

            const Editor = ({ text }: { text: string }): ReactNode => (
                <GtkTextView
                    ref={textViewRef}
                    buffer={
                        <GtkTextBuffer
                            text={text}
                            onNotifyCursorPosition={(offset) => {
                                offsets.push(offset);
                            }}
                        />
                    }
                />
            );

            const { rerender } = await render(<Editor text={"one\ntwo\nthree"} />);

            await act(() => {
                const buffer = mounted(textViewRef).getBuffer();
                buffer.placeCursor(buffer.getIterAtOffset(5));
            });

            offsets.length = 0;
            await rerender(<Editor text={"one\ntwo\nthree\nfour"} />);
            await rerender(<Editor text="one" />);
            expect(offsets).toEqual([3]);
        });
    });

    describe.each([BUFFER_TEXT, BUFFER_CHILDREN])("$name cursor in lines", (testCase) => {
        it.each(REFUSED_BUFFER_KEYS)("stays when a handler refuses $key and changes a later line", async (refused) => {
            const field = { ...testCase, widget: () => mounted(textViewRef), cursor: viewCursor };
            await renderField(field, withoutCursor(refused.from), countRefusal);
            await userEvent.type(field.widget(), refused.key, { initialSelectionStart: refused.from.indexOf("|") });
            expect(markedText(field)).toBe(refused.to);
        });

        it("stays after the same letter when a handler lays out a long line anew", async () => {
            const words = Array.from({ length: 400 }, (_, index) => `word${String(index)}`).join(" ");
            const field = { ...testCase, widget: () => mounted(textViewRef), cursor: viewCursor };
            await renderField(field, `${words} | ${words}`, (text) => String(text).replaceAll(" ", "\n"));
            await userEvent.type(field.widget(), "x", { initialSelectionStart: words.length + 1 });
            const lines = words.replaceAll(" ", "\n");
            expect(viewText()).toBe(`${lines}\nx|\n${lines}`);
            expect(viewCursor()).toBe(lines.length + 2);
        });
    });

    describe("GtkTextBuffer cursor", () => {
        it("stays after the text a handler transforms", async () => {
            await renderField(BUFFER_TEXT, "AB", upperCase);
            await userEvent.type(mounted(textViewRef), "xy", { initialSelectionStart: 1 });
            expect(viewText()).toBe("AXYB");
            expect(viewCursor()).toBe(3);
        });

        it("stays after the typed text when a handler replaces text before it", async () => {
            await renderField(BUFFER_TEXT, "tail", shortcodes);
            await userEvent.type(mounted(textViewRef), ":x:!", { initialSelectionStart: 0 });
            expect(viewText()).toBe("✗!tail");
            expect(viewCursor()).toBe(2);
        });

        it("keeps a selection and its direction when the app renders new text", async () => {
            const { rerender } = await render(
                <GtkTextView ref={textViewRef} buffer={<GtkTextBuffer text="hello world" />} />,
            );

            const buffer = mounted(textViewRef).getBuffer();
            buffer.selectRange(buffer.getIterAtOffset(0), buffer.getIterAtOffset(5));
            await rerender(<GtkTextView ref={textViewRef} buffer={<GtkTextBuffer text="HELLO WORLD" />} />);
            expect(viewCursor()).toBe(0);
            expect(buffer.getIterAtMark(buffer.getSelectionBound()).getOffset()).toBe(5);
        });
    });

    it("keeps an image in a buffer with hidden text whose handler renders all of its text", async () => {
        await renderField(WHOLE_BUFFER_TEXT, "Title\nDetails", accept);
        const buffer = await hideTextFrom(5);

        await act(() => {
            buffer.insertPaintable(buffer.getStartIter(), lookupIconPaintable("folder-symbolic"));
        });

        await userEvent.type(mounted(textViewRef), "A", { initialSelectionStart: 1 });
        expect(getBufferText(buffer)).toBe("ATitle\nDetails");
        expect(countPaintables(buffer)).toBe(1);
    });

    it("keeps the hidden text of a buffer whose handler renders only the text it shows", async () => {
        await renderField(BUFFER_TEXT, "Title\nDetails", accept);
        const buffer = await hideTextFrom(5);
        await userEvent.type(mounted(textViewRef), "A", { initialSelectionStart: 0 });
        expect(viewText()).toBe("ATitle");
        expect(getBufferText(buffer)).toBe("ATitle\nDetails");
        expect(buffer.canUndo).toBe(true);
    });

    it("reads a text buffer's text once per edit and not when the app renders it again", async () => {
        const rerenders: (() => void)[] = [];

        const Editor = (): ReactNode => {
            const [text, setText] = useState("hello");
            const [renders, setRenders] = useState(0);
            rerenders.push(() => setRenders(renders + 1));

            return <GtkTextView ref={textViewRef} buffer={<GtkTextBuffer text={text} onNotifyText={setText} />} />;
        };

        await render(<Editor />);

        await act(() => {
            const buffer = mounted(textViewRef).getBuffer();
            buffer.placeCursor(buffer.getIterAtOffset(5));
        });

        const readsSince = watchTextReads();
        await userEvent.type(mounted(textViewRef), "a");
        const perEdit = readsSince();
        await act(() => rerenders.at(-1)?.());
        expect({ perEdit, perRender: readsSince() }).toEqual({ perEdit: 1, perRender: 0 });
    });

    describe("GtkTextBuffer undo history", () => {
        it("undoes and redoes the words typed into a buffer whose handler renders them", async () => {
            await renderField(BUFFER_TEXT, "", accept);
            await userEvent.type(mounted(textViewRef), "one two");
            await userEvent.keyboard(mounted(textViewRef), UNDO);
            expect(viewText()).toBe("one");
            await userEvent.keyboard(mounted(textViewRef), REDO);
            expect(viewText()).toBe("one two");
        });

        it("undoes a word typed into a buffer with hidden text whose handler renders all of it", async () => {
            await renderField(WHOLE_BUFFER_TEXT, "Title\nDetails", accept);
            const buffer = await hideTextFrom(5);
            await userEvent.type(mounted(textViewRef), "Sub", { initialSelectionStart: 0 });
            expect(getBufferText(buffer)).toBe("SubTitle\nDetails");
            await userEvent.keyboard(mounted(textViewRef), UNDO);
            expect(getBufferText(buffer)).toBe("Title\nDetails");
        });

        it("starts over when the app renders other text", async () => {
            const renderText = await renderEditor();
            await userEvent.type(mounted(textViewRef), "draft");
            await renderText("loaded");
            await userEvent.keyboard(mounted(textViewRef), UNDO);
            expect(viewText()).toBe("loaded");
        });

        describe.each([BUFFER_TEXT, BUFFER_CHILDREN, SOURCE_BUFFER_TEXT])("$name", (testCase) => {
            it("undoes and redoes each edit with the text its handler renders", async () => {
                await renderField(testCase, "", upperCase);
                await userEvent.type(mounted(textViewRef), "ab");
                expect(await undoAll()).toEqual(["A", ""]);
                expect(await redoAll()).toEqual(["A", "AB"]);
            });

            it("undoes typing over a selection with the text its handler renders", async () => {
                await renderField(testCase, "ONE TWO", upperCase);
                await userEvent.type(mounted(textViewRef), "x", { initialSelectionStart: 4, initialSelectionEnd: 7 });
                expect(viewText()).toBe("ONE X");
                expect(await undoAll()).toEqual(["ONE TWO"]);
            });

            it("undoes and redoes the edits around a character its handler refuses", async () => {
                await renderField(testCase, "", digitsOnly);
                await userEvent.type(mounted(textViewRef), "1a2");
                expect(viewText()).toBe("12");
                expect((await undoAll()).at(-1)).toBe("");
                expect((await redoAll()).at(-1)).toBe("12");
            });
        });

        it("leaves the steps of a buffer whose text the app does not render to GTK", async () => {
            await render(<GtkTextView ref={textViewRef} buffer={<GtkTextBuffer defaultText="one two" />} />);
            await userEvent.type(mounted(textViewRef), "x", { initialSelectionStart: 4, initialSelectionEnd: 7 });
            expect(await undoAll()).toEqual(["one ", "one two"]);
        });

        it("starts over when a handler renders an image, which GTK's history does not record", async () => {
            const icon = lookupIconPaintable("folder-symbolic");

            const Editor = (): ReactNode => {
                const [text, setText] = useState("");

                return (
                    <GtkTextView
                        ref={textViewRef}
                        buffer={
                            <GtkTextBuffer onChanged={(buffer) => setText(buffer.text)}>
                                {text.endsWith(":x:") ? <GtkTextChildAnchor paintable={icon} /> : text}
                            </GtkTextBuffer>
                        }
                    />
                );
            };

            await render(<Editor />);
            await userEvent.type(mounted(textViewRef), ":x:");
            const buffer = mounted(textViewRef).getBuffer();
            expect(countPaintables(buffer)).toBe(1);
            expect(buffer.canUndo).toBe(false);
        });

        it("takes edits after the app turns the history off and on as an edit ends", async () => {
            await renderField(BUFFER_TEXT, "", upperCase);
            const buffer = mounted(textViewRef).getBuffer();

            await act(() => {
                buffer.insertInteractiveAtCursor("a", -1, true);
                buffer.enableUndo = false;
                buffer.enableUndo = true;
            });

            await userEvent.type(mounted(textViewRef), "b", { shouldFocus: false });
            expect(viewText()).toBe("AB");
            expect(await undoAll()).toEqual(["A"]);
        });
    });
});

describe.runIf(future.v3ControlledRestore)("controlled props with future.v3ControlledRestore", () => {
    describe.each(CASES)("$name", (testCase) => {
        it("restores the rendered value when the handler ignores the change", async () => {
            expect(await changeField(testCase, testCase.initial, null)).toBe(testCase.initial);
        });

        it("restores the rendered value when the handler renders it again", async () => {
            expect(await changeField(testCase, testCase.initial, keep)).toBe(testCase.initial);
        });
    });

    it("restores a read-only entry without calling a handler", async () => {
        await render(<GtkEntry ref={entryRef} text="ab" />);
        await userEvent.type(mounted(entryRef), "x");
        expect(mounted(entryRef).getText()).toBe("ab");
    });

    it("reports a restored change to the handler once", async () => {
        const changes: string[] = [];
        await render(<GtkEntry ref={entryRef} text="ab" onChanged={(entry) => changes.push(entry.getText())} />);
        await userEvent.type(mounted(entryRef), "x");
        expect(changes).toEqual(["abx"]);
        expect(mounted(entryRef).getText()).toBe("ab");
    });

    it("shows the text a handler transforms the change into", async () => {
        expect(await changeField(ENTRY_TEXT, "ab", upperCase)).toBe("ABX");
    });

    it("keeps the cursor where the user left it when the handler ignores the change", async () => {
        await renderField(ENTRY_TEXT, "ab", null);
        const entry = await typeIntoEntry("x");
        expect(entry.getText()).toBe("ab");
        expect(entry.getPosition()).toBe(2);
    });

    it("reports only the cursor positions the user and the restore leave", async () => {
        const positions: number[] = [];

        await render(
            <GtkEntry
                ref={entryRef}
                text="ab"
                onNotifyCursorPosition={(position) => {
                    positions.push(position);
                }}
            />,
        );

        await userEvent.type(mounted(entryRef), "x");
        positions.length = 0;
        await userEvent.type(mounted(entryRef), "y", { shouldFocus: false });
        expect(positions).toEqual([3, 2]);
    });

    it("keeps a text view's cursor where the user left it when the handler ignores the change", async () => {
        await renderField(BUFFER_TEXT, "abc", null);
        await userEvent.type(mounted(textViewRef), "x", { initialSelectionStart: 1 });
        expect(viewText()).toBe("abc");
        expect(viewCursor()).toBe(1);
    });

    it("keeps a text buffer's undo history across a restore", async () => {
        await renderField(BUFFER_TEXT, "", digitsOnly);
        await userEvent.type(mounted(textViewRef), "12a");
        expect(viewText()).toBe("12");
        expect(mounted(textViewRef).getBuffer().getCanUndo()).toBe(true);
        await userEvent.type(mounted(textViewRef), "3");
        await userEvent.keyboard(mounted(textViewRef), UNDO);
        expect(viewText()).toBe("12");
    });

    it("reports a restored text buffer edit to its handlers once", async () => {
        const changes: string[] = [];
        const userActions: string[] = [];

        await render(
            <GtkTextView
                ref={textViewRef}
                buffer={
                    <GtkTextBuffer
                        text="ab"
                        onChanged={(buffer) => changes.push(buffer.text)}
                        onEndUserAction={(buffer) => userActions.push(buffer.text)}
                    />
                }
            />,
        );

        await userEvent.type(mounted(textViewRef), "x");
        expect(changes).toEqual(["abx"]);
        expect(userActions).toEqual(["abx"]);
        expect(viewText()).toBe("ab");
    });

    it("restores a slider whose handler rounds the change back to the rendered value", async () => {
        const Slider = (): ReactNode => {
            const [value, setValue] = useState(20);

            return (
                <GtkScale
                    ref={scaleRef}
                    adjustment={
                        <GtkAdjustment
                            lower={0}
                            upper={100}
                            value={value}
                            onValueChanged={(adjustment) => setValue(Math.round(adjustment.getValue() / 10) * 10)}
                        />
                    }
                />
            );
        };

        await render(<Slider />);
        await userEvent.slide(mounted(scaleRef), 24);
        expect(mounted(scaleRef).getValue()).toBe(20);
    });

    it("keeps the widget's value and lets the user change it once the prop is removed", async () => {
        const { rerender } = await render(<Toggle active />);
        await rerender(<Toggle />);
        expect(mounted(checkRef).getActive()).toBe(true);
        await userEvent.click(mounted(checkRef));
        expect(mounted(checkRef).getActive()).toBe(false);
    });

    it("restores an entry whose buffer element writes other text, without calling its handler", async () => {
        const { changes, writeBuffer } = await renderBufferedEntry();
        await writeBuffer("two");
        expect(mounted(entryRef).getText()).toBe("fixed");
        expect(changes).toEqual([]);
    });

    it.each([
        { order: "text before value", props: { text: "05", value: 5 } },
        { order: "value before text", props: { value: 5, text: "05" } },
    ])("restores a spin button's interdependent text and value given $order", async ({ props }) => {
        await render(
            <GtkSpinButton
                ref={spinRef}
                adjustment={<GtkAdjustment lower={0} upper={10} stepIncrement={1} />}
                {...props}
            />,
        );

        await userEvent.keyboard(mounted(spinRef), "{ArrowUp}");
        expect(mounted(spinRef).getValue()).toBe(5);
        expect(mounted(spinRef).getText()).toBe("05");
    });

    it("selects the rendered page once the notebook's pages are placed", async () => {
        await render(
            <GtkNotebook ref={notebookRef} page={1}>
                {TABS.map((tab) => (
                    <GtkNotebookPage key={tab} tabLabel={tab}>
                        <GtkLabel>{`${tab} page`}</GtkLabel>
                    </GtkNotebookPage>
                ))}
            </GtkNotebook>,
        );

        expect(mounted(notebookRef).getCurrentPage()).toBe(1);
    });

    it("selects the rendered item once the drop-down's model is placed", async () => {
        await render(<GtkDropDown ref={dropDownRef} model={<GtkStringList strings={STRINGS} />} selected={2} />);
        expect(mounted(dropDownRef).getSelected()).toBe(2);
    });

    describe("the value rendered on a scrolled window's adjustment", () => {
        it("is the scroll position once the content has its height", async () => {
            await render(<ScrolledLines value={900} />);
            await expectScrolledTo(900);
        });

        it("comes closer as the content grows", async () => {
            const { rerender } = await render(<ScrolledLines value={900} count={30} />);
            await expectScrolledTo(600);
            await rerender(<ScrolledLines value={900} />);
            await expectScrolledTo(900);
        });

        it("comes back once the view is short enough for it", async () => {
            const { rerender } = await render(<ScrolledLines value={2700} height={600} />);
            await expectScrolledTo(2400);
            await rerender(<ScrolledLines value={2700} />);
            await expectScrolledTo(2700);
        });
    });
});

describe.skipIf(future.v3ControlledRestore)("controlled props without future.v3ControlledRestore", () => {
    describe.each(CASES)("$name", (testCase) => {
        it("keeps a change the handler ignores", async () => {
            expect(await changeField(testCase, testCase.initial, null)).toBe(testCase.changed);
        });

        it("keeps a change while the handler renders the old value again", async () => {
            expect(await changeField(testCase, testCase.initial, keep)).toBe(testCase.changed);
        });
    });

    it.each(TYPED_FIELDS)(
        "keeps the cursor of $name after the typed text that late updates bring back",
        async (field) => {
            const Field = field.field;
            const { rerender } = await render(<Field value="" onUserChange={ignoreChange} />);
            await userEvent.type(field.widget(), "ab");
            await rerender(<Field value="a" onUserChange={ignoreChange} />);
            await rerender(<Field value="ab" onUserChange={ignoreChange} />);
            expect(markedText(field)).toBe("ab|");
        },
    );

    it("shows the text a buffer element writes, without calling the entry's handler", async () => {
        const { changes, writeBuffer } = await renderBufferedEntry();
        await writeBuffer("two");
        expect(mounted(entryRef).getText()).toBe("two");
        expect(changes).toEqual([]);
    });

    it("resets a removed active prop to its default", async () => {
        const { rerender } = await render(<Toggle active />);
        await rerender(<Toggle />);
        expect(mounted(checkRef).getActive()).toBe(false);
    });
});
