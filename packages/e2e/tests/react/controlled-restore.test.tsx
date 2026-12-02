/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkAdjustment,
    GtkCheckButton,
    GtkDropDown,
    GtkEntry,
    GtkEntryBuffer,
    GtkExpander,
    GtkLabel,
    GtkNotebook,
    GtkNotebookPage,
    GtkScale,
    GtkSpinButton,
    GtkStringList,
    GtkSwitch,
    GtkTextBuffer,
    GtkTextView,
    GtkToggleButton,
} from "@gtkx/jsx/gtk";
import { act, render, screen, type TypeOptions, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";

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

const accept = <V,>(proposed: V): V => proposed;
const keep = <V,>(_proposed: V, current: V | undefined): V | undefined => current;
const ignoreChange = (): void => undefined;
const upperCase = (proposed: unknown): string => String(proposed).toUpperCase();
const digitsOnly = (proposed: unknown): string => String(proposed).replaceAll(/\D/g, "");

const STRINGS = ["Red", "Green", "Blue"];
const TABS = ["First", "Second", "Third"];
const UNDO = "{Control>}z{/Control}";
const REDO = "{Control>}y{/Control}";
const entryRef = createRef<Gtk.Entry>();
const checkRef = createRef<Gtk.CheckButton>();
const toggleRef = createRef<Gtk.ToggleButton>();
const switchRef = createRef<Gtk.Switch>();
const spinRef = createRef<Gtk.SpinButton>();
const scaleRef = createRef<Gtk.Scale>();
const dropDownRef = createRef<Gtk.DropDown>();
const expanderRef = createRef<Gtk.Expander>();
const notebookRef = createRef<Gtk.Notebook>();
const textViewRef = createRef<Gtk.TextView>();

const mounted = <T,>(ref: { current: T | null }): T => {
    if (ref.current === null) {
        throw new Error("The element was not mounted");
    }

    return ref.current;
};

const viewText = (): string => mounted(textViewRef).getBuffer().text;
const viewCursor = (): number => mounted(textViewRef).getBuffer().cursorPosition;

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
            <GtkSwitch ref={switchRef} active={value as boolean} onNotifyActive={(active) => onUserChange(active)} />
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
                onNotifySelected={(selected) => onUserChange(selected)}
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
            <GtkExpander
                ref={expanderRef}
                label="More"
                expanded={value as boolean}
                onNotifyExpanded={(expanded) => onUserChange(expanded)}
            >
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
];

const renderField = async <V,>(testCase: ControlledCase<V>, initial: V | undefined, answer: Answer<V> | null) => {
    const Field = testCase.field;
    const Harness = (): ReactNode => {
        const [state, setState] = useState({ value: initial });
        const onUserChange = (proposed: V): void => {
            if (answer !== null) {
                setState({ value: answer(proposed, state.value) });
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

const typeIntoEntry = async (
    testCase: ControlledCase<boolean | number | string>,
    initial: string,
    answer: Answer<boolean | number | string> | null,
    text: string,
    options?: TypeOptions,
): Promise<Gtk.Entry> => {
    await renderField(testCase, initial, answer);
    await userEvent.type(mounted(entryRef), text, options);

    return mounted(entryRef);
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

describe("controlled props", () => {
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

        it("leaves the value to the widget when the prop is undefined", async () => {
            await renderField(testCase, undefined, keep);
            const before = testCase.read();
            await testCase.change();
            expect(testCase.read()).not.toBe(before);
        });
    });

    describe.each([ENTRY_TEXT, ENTRY_BUFFER_TEXT])("GtkEntry cursor across a write of $name", (testCase) => {
        it("stays after the text a handler transforms", async () => {
            const entry = await typeIntoEntry(testCase, "ab", upperCase, "xy");
            expect(entry.getText()).toBe("ABXY");
            expect(entry.getPosition()).toBe(4);
        });

        it("stays within the text a handler filters", async () => {
            const entry = await typeIntoEntry(testCase, "", digitsOnly, "1a2");
            expect(entry.getText()).toBe("12");
            expect(entry.getPosition()).toBe(2);
        });

        it("stays where the user typed when the handler renders the typed text", async () => {
            const entry = await typeIntoEntry(testCase, "ac", accept, "b", { initialSelectionStart: 1 });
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

    describe("GtkTextBuffer cursor", () => {
        it("stays after the text a handler transforms", async () => {
            await renderField(BUFFER_TEXT, "AB", upperCase);
            await userEvent.type(mounted(textViewRef), "xy", { initialSelectionStart: 1 });
            expect(viewText()).toBe("AXYB");
            expect(viewCursor()).toBe(3);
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

    describe("GtkTextBuffer undo history", () => {
        it("undoes and redoes the words typed into a buffer whose handler renders them", async () => {
            await renderField(BUFFER_TEXT, "", accept);
            await userEvent.type(mounted(textViewRef), "one two");
            await userEvent.keyboard(mounted(textViewRef), UNDO);
            expect(viewText()).toBe("one");
            await userEvent.keyboard(mounted(textViewRef), REDO);
            expect(viewText()).toBe("one two");
        });

        it("starts over when the app renders other text", async () => {
            const renderText = await renderEditor();
            await userEvent.type(mounted(textViewRef), "draft");
            await renderText("loaded");
            await userEvent.keyboard(mounted(textViewRef), UNDO);
            expect(viewText()).toBe("loaded");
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
        const entry = await typeIntoEntry(ENTRY_TEXT, "ab", null, "x");
        expect(entry.getText()).toBe("ab");
        expect(entry.getPosition()).toBe(2);
    });

    it("keeps a text view's cursor where the user left it when the handler ignores the change", async () => {
        await renderField(BUFFER_TEXT, "abc", null);
        await userEvent.type(mounted(textViewRef), "x", { initialSelectionStart: 1 });
        expect(viewText()).toBe("abc");
        expect(viewCursor()).toBe(2);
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
