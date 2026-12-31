import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { GtkDrawingArea, GtkEventControllerKey, type GtkIMContextProps, GtkWindow } from "@gtkx/jsx/gtk";
import { createElementComponent, createPortal, flushSync, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, render, userEvent } from "@gtkx/testing";
import { createRef, type RefObject, useState } from "react";
import { describe, expect, it, vi } from "vitest";

type Field = {
    window: RefObject<Gtk.Window | null>;
    area: RefObject<Gtk.DrawingArea | null>;
    controller: RefObject<Gtk.EventControllerKey | null>;
    inputMethod: RefObject<RecordedInputMethodBase | null>;
    setInputs: (inputs: string[]) => void;
    setOpen: (isOpen: boolean) => void;
};

const removals: { name: string; remove: (field: Field) => void }[] = [
    { name: "closes the window", remove: ({ window }) => window.current?.close() },
    { name: "destroys the window", remove: ({ window }) => window.current?.destroy() },
    {
        name: "removes the window",
        remove: ({ setOpen }) => {
            flushSync(() => setOpen(false));
        },
    },
    {
        name: "removes the input method",
        remove: ({ setInputs }) => {
            flushSync(() => setInputs([]));
        },
    },
    {
        name: "replaces the input method",
        remove: ({ setInputs }) => {
            flushSync(() => setInputs(["second"]));
        },
    },
    {
        name: "places another input method after it",
        remove: ({ setInputs }) => {
            flushSync(() => setInputs(["first", "second"]));
        },
    },
];

const renderField = async (onCommit: (field: Field) => void, onPreeditEnd?: () => void): Promise<Field> => {
    const field: Field = {
        window: createRef(),
        area: createRef(),
        controller: createRef(),
        inputMethod: createRef(),
        setInputs: () => undefined,
        setOpen: () => undefined,
    };

    const App = () => {
        const [inputs, setInputs] = useState(["first"]);
        const [isOpen, setOpen] = useState(true);
        field.setInputs = setInputs;
        field.setOpen = setOpen;

        return (
            isOpen && (
                <GtkWindow ref={field.window}>
                    <GtkDrawingArea
                        ref={field.area}
                        focusable
                        controllers={
                            <GtkEventControllerKey ref={field.controller}>
                                {inputs.map((input) => (
                                    <RecordedInputMethod
                                        key={input}
                                        ref={field.inputMethod}
                                        onCommit={() => onCommit(field)}
                                        onPreeditEnd={onPreeditEnd}
                                    />
                                ))}
                            </GtkEventControllerKey>
                        }
                    />
                </GtkWindow>
            )
        );
    };

    await render(<App />, { container: rootElement });
    await act(() => field.area.current?.grabFocus());

    return field;
};

const typeKey = async ({ area }: Field): Promise<void> => {
    if (area.current !== null) {
        await userEvent.keyboard(area.current, "x");
    }
};

class RecordedInputMethodBase extends Gtk.IMContext {
    readonly events: string[] = [];
    isFocused = false;
    preedit = "";

    insert(): void {
        this.emit("commit", "x");
        this.events.push("handled");
    }

    override vfuncFilterKeypress(event: Gdk.Event): boolean {
        if (event.getEventType() === Gdk.EventType.KEY_PRESS) {
            this.insert();
        }

        return true;
    }

    override vfuncFocusIn(): void {
        this.isFocused = true;
    }

    override vfuncFocusOut(): void {
        this.isFocused = false;
    }

    override vfuncGetPreeditString(): [string, Pango.AttrList, number] {
        return [this.preedit, new Pango.AttrList(), 0];
    }

    override vfuncReset(): void {
        this.events.push("reset");

        if (this.preedit !== "") {
            this.emit("commit", this.preedit);
            this.preedit = "";
            this.emit("preedit-end");
        }
    }

    override vfuncSetClientWidget(widget: Gtk.Widget | null): void {
        this.events.push(widget === null ? "no client widget" : "client widget");
    }
}

const RecordedInputMethod = createElementComponent<GtkIMContextProps<RecordedInputMethodBase>>(
    "GtkxKeyControllerInputMethod",
    registerClass(RecordedInputMethodBase, { typeName: "GtkxKeyControllerInputMethod" }),
);

describe("an input method in a key controller", () => {
    it.each(removals)("stays set until a handler that $name returns", async ({ remove }) => {
        const field = await renderField(remove);
        const inputMethod = field.inputMethod.current;
        await typeKey(field);
        expect(inputMethod?.events).toEqual(["client widget", "handled", "reset", "no client widget"]);
    });

    it.each(removals)("stays set until a handler that $name returns, outside of a key event", async ({ remove }) => {
        const field = await renderField(remove);
        const inputMethod = field.inputMethod.current;
        await act(() => inputMethod?.insert());
        expect(inputMethod?.events).toEqual(["client widget", "handled", "reset", "no client widget"]);
    });

    it("takes over from the one whose handler replaces it", async () => {
        const field = await renderField(({ setInputs }) => {
            flushSync(() => setInputs(["second"]));
        });

        await typeKey(field);
        const inputMethod = field.inputMethod.current;
        expect(field.controller.current?.getImContext()).toBe(inputMethod);
        expect(inputMethod?.events).toEqual(["client widget"]);
        await typeKey(field);
        expect(inputMethod?.events).toEqual(["client widget", "handled"]);
    });

    it("has the focus of a field that a new window focuses", async () => {
        const field = await renderField(() => undefined);
        expect(field.inputMethod.current?.isFocused).toBe(true);
    });

    it("has the focus when it is added to a focused field, until it is removed", async () => {
        const field = await renderField(() => undefined);
        const first = field.inputMethod.current;
        await act(() => field.setInputs([]));
        expect(first?.isFocused).toBe(false);
        await act(() => field.setInputs(["second"]));
        expect(field.inputMethod.current?.isFocused).toBe(true);
    });

    it("hands the focus of its field to the one that replaces it", async () => {
        const field = await renderField(() => undefined);
        const first = field.inputMethod.current;
        await act(() => field.setInputs(["second"]));
        expect(first?.isFocused).toBe(false);
        expect(field.inputMethod.current?.isFocused).toBe(true);
    });

    it("does not have the focus when it replaces one in a field without it", async () => {
        const field = await renderField(() => undefined);
        await act(() => field.window.current?.setFocus(null));
        await act(() => field.setInputs(["second"]));
        expect(field.inputMethod.current?.isFocused).toBe(false);
    });

    it("commits and ends its composition when it is removed", async () => {
        const onCommit = vi.fn();
        const onPreeditEnd = vi.fn();
        const field = await renderField(onCommit, onPreeditEnd);

        if (field.inputMethod.current !== null) {
            field.inputMethod.current.preedit = "x";
        }

        await act(() => field.setInputs([]));
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(onPreeditEnd).toHaveBeenCalledTimes(1);
    });

    it("is set while the controller has no widget", async () => {
        const controller = createRef<Gtk.EventControllerKey>();
        const inputMethod = createRef<RecordedInputMethodBase>();

        await render(
            createPortal(
                <GtkEventControllerKey ref={controller}>
                    <RecordedInputMethod ref={inputMethod} />
                </GtkEventControllerKey>,
                rootElement,
            ),
        );

        expect(controller.current?.getImContext()).toBe(inputMethod.current);
    });

    it("stays with a widget that a handler moves to another window", async () => {
        const target = new Gtk.Window();

        const field = await renderField(({ window, area }) => {
            if (target.getChild() === null) {
                window.current?.setChild(null);
                target.setChild(area.current);
                target.present();
            }
        });

        await typeKey(field);
        expect(field.controller.current?.getImContext()).toBe(field.inputMethod.current);
        await act(() => field.area.current?.grabFocus());
        await typeKey(field);
        expect(field.inputMethod.current?.events).toEqual(["client widget", "handled", "handled"]);
        await act(() => target.destroy());
        expect(field.inputMethod.current?.events.slice(-2)).toEqual(["reset", "no client widget"]);
    });
});
