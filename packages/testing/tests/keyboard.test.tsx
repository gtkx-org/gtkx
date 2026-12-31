/// <reference types="@gtkx/react/env" />
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { AdwApplication, AdwApplicationWindow, AdwDialog, AdwEntryRow, AdwWindow } from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkButton,
    GtkCallbackAction,
    GtkCheckButton,
    GtkColorChooserWidget,
    GtkComboBoxText,
    GtkDrawingArea,
    GtkEditableLabel,
    GtkEntry,
    GtkEventControllerKey,
    GtkEventControllerLegacy,
    GtkFileChooserWidget,
    GtkFontDialogButton,
    GtkLabel,
    GtkListBox,
    GtkMenuButton,
    GtkPopover,
    GtkSearchBar,
    GtkSearchEntry,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
    GtkStack,
    GtkStackPage,
    GtkSwitch,
    GtkTextView,
    GtkTreeView,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { GtkSourceView } from "@gtkx/jsx/gtksource";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { flushSync, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { Activity, createRef, type ReactNode, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "./criticals.js";

const editableFields = [
    ["GtkEntry", <GtkEntry key="entry" accessibleLabel="To" />],
    [
        "AdwEntryRow",
        <GtkListBox key="list">
            <AdwEntryRow title="To" />
        </GtkListBox>,
    ],
] as const;

const TypeToEdit = () => {
    const [text, setText] = useState<string | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkDrawingArea
                name="grid"
                focusable
                contentWidth={100}
                contentHeight={100}
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(keyval) => {
                            setText(String.fromCodePoint(Gdk.keyvalToUnicode(keyval)));

                            return Gdk.EVENT_STOP;
                        }}
                    />
                }
            />
            {text !== null && (
                <GtkEntry
                    name="editor"
                    text={text}
                    onChanged={(entry) => setText(entry.getText())}
                    ref={(entry) => {
                        entry?.grabFocusWithoutSelecting();
                        entry?.setPosition(-1);
                    }}
                />
            )}
        </GtkBox>
    );
};

const renderKeyLog = async (events: string[]): Promise<Gtk.Widget> => {
    await render(
        <GtkBox
            name="keys"
            focusable
            controllers={
                <GtkEventControllerKey
                    onKeyPressed={(keyval) => {
                        events.push(`+${String.fromCodePoint(Gdk.keyvalToUnicode(keyval))}`);

                        return Gdk.EVENT_STOP;
                    }}
                    onKeyReleased={(keyval) => {
                        events.push(`-${String.fromCodePoint(Gdk.keyvalToUnicode(keyval))}`);
                    }}
                />
            }
        />,
    );

    return screen.getByName("keys");
};

const Location = () => {
    const [location, setLocation] = useState<string | null>(null);

    return location === null ? (
        <GtkEntry name="location" onActivate={(entry) => setLocation(entry.getText())} />
    ) : (
        <GtkLabel label={`Opened ${location}`} />
    );
};

const Block = () => {
    const [text, setText] = useState("");

    return (
        <GtkEntry
            key={text.startsWith("# ") ? "heading" : "paragraph"}
            name="block"
            text={text}
            onChanged={(entry) => setText(entry.getText())}
            ref={(entry) => {
                entry?.grabFocusWithoutSelecting();
                entry?.setPosition(-1);
            }}
        />
    );
};

const editableField = (): Gtk.Accessible => screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "To" });

const describeKeyEvent = (controller: Gtk.EventControllerKey): string => {
    const event = controller.getCurrentEvent();

    if (!(event instanceof Gdk.KeyEvent)) {
        return "no event";
    }

    return [
        event.getEventType() === Gdk.EventType.KEY_PRESS ? "press" : "release",
        Gdk.keyvalName(event.getKeyval()),
        event.getKeycode(),
        event.getModifierState(),
        event.isModifier() ? "modifier" : "key",
        controller.getCurrentEventDevice()?.getSource() === Gdk.InputSource.KEYBOARD ? "keyboard" : "no keyboard",
        `state ${controller.getCurrentEventState()}`,
        `group ${controller.getGroup()}`,
    ].join(" ");
};

const describeLegacyKeyEvent = (event: Gdk.KeyEvent, controller: Gtk.EventControllerLegacy): string =>
    [
        event.getEventType() === Gdk.EventType.KEY_PRESS ? "press" : "release",
        Gdk.keyvalName(event.getKeyval()),
        event.getKeycode(),
        event.getModifierState(),
        event.isModifier() ? "modifier" : "key",
        controller.getCurrentEvent() === event ? "current" : "not current",
        controller.getCurrentEventState(),
    ].join(" ");

class WordProposalBase extends GObject.Object implements GtkSource.CompletionProposalImpl {
    word = "";

    vfuncGetTypedText(): string {
        return this.word;
    }
}

const WordProposal = registerClass(WordProposalBase, {
    typeName: "TestingWordProposal",
    implements: [GtkSource.CompletionProposal],
});

class WordProviderBase extends GObject.Object implements GtkSource.CompletionProviderImpl {
    vfuncPopulateAsync(
        _context: GtkSource.CompletionContext,
        cancellable: Gio.Cancellable | null,
        callback: Gio.AsyncReadyCallback | null,
    ): void {
        const model = Gio.ListStore.new(WordProposal);

        model.splice(
            0,
            0,
            ["first", "second"].map((word) => {
                const proposal = new WordProposal();
                proposal.word = word;

                return proposal;
            }),
        );

        const value = new GObject.Value();
        value.init(Gio.ListStore);
        value.setObject(model);
        Gio.Task.new(this, cancellable, callback).returnValue(value);
    }

    vfuncPopulateFinish(result: Gio.AsyncResult): Gio.ListModel {
        const [, model] = result instanceof Gio.Task ? result.propagateValue() : [false, null];

        if (!(model instanceof Gio.ListStore)) {
            throw new Error("Completion task returned no model");
        }

        return model;
    }

    vfuncDisplay(
        _context: GtkSource.CompletionContext,
        proposal: GtkSource.CompletionProposal,
        cell: GtkSource.CompletionCell,
    ): void {
        if (proposal instanceof WordProposal && cell.getColumn() === GtkSource.CompletionColumn.TYPED_TEXT) {
            cell.setText(proposal.word);
        }
    }

    vfuncActivate(context: GtkSource.CompletionContext, proposal: GtkSource.CompletionProposal): void {
        if (proposal instanceof WordProposal) {
            context.getBuffer()?.insertAtCursor(proposal.word, -1);
        }
    }
}

const WordProvider = registerClass(WordProviderBase, {
    typeName: "TestingWordProvider",
    implements: [GtkSource.CompletionProvider],
});

describe("Unicode keyboard input", () => {
    describe.skipIf(future.v3RealKeyEvents)("without future.v3RealKeyEvents", () => {
        it.each(["a", "é", "λ", "🚀", "Aλ🚀Z"])("delivers each character of %s once", async (input) => {
            const pressed: number[] = [];
            const released: number[] = [];

            await render(
                <GtkBox
                    name="keys"
                    focusable
                    controllers={
                        <GtkEventControllerKey
                            onKeyPressed={(keyval) => {
                                pressed.push(Gdk.keyvalToUnicode(keyval));

                                return Gdk.EVENT_STOP;
                            }}
                            onKeyReleased={(keyval) => {
                                released.push(Gdk.keyvalToUnicode(keyval));
                            }}
                        />
                    }
                />,
            );

            await userEvent.keyboard(screen.getByName("keys"), input);
            const expected = Array.from(input, (character) => character.codePointAt(0));
            expect(pressed).toEqual(expected);
            expect(released).toEqual(expected);
        });
    });

    it("presses and holds a character key named in braces", async () => {
        const events: string[] = [];
        await userEvent.keyboard(await renderKeyLog(events), "{=}{a>}b{/a}");
        expect(events).toEqual(["+=", "-=", "+a", "+b", "-b", "-a"]);
    });

    it("presses a held key as often as its count says, and releases it after a slash", async () => {
        const events: string[] = [];
        await userEvent.keyboard(await renderKeyLog(events), "{a>3/}{=>2}b{/=}");
        expect(events).toEqual(["+a", "+a", "+a", "-a", "+=", "+=", "+b", "-b", "-="]);
    });

    it.each(["{a>3x}", "{a>3//}", "{>3/}"])(
        "rejects the malformed count of %s before sending any key",
        async (input) => {
            const events: string[] = [];
            await expect(userEvent.keyboard(await renderKeyLog(events), `b${input}`)).rejects.toThrow();
            expect(events).toEqual([]);
        },
    );
});

describe("keyboard text input", () => {
    it("types printable keys into a focused entry through its input method", async () => {
        await render(<GtkEntry name="name" />);
        const name = screen.getByName("name");
        await userEvent.keyboard(name, "Ada Lovelace");
        expect(name).toHaveDisplayValue("Ada Lovelace");
    });

    it("types printable keys and Enter into a focused text view through its input method", async () => {
        await render(<GtkTextView name="notes" />);
        const notes = screen.getByName("notes");
        await userEvent.keyboard(notes, "Ada{Enter}é");
        expect(notes).toHaveDisplayValue("Ada\né");
    });

    it("types a character the keyboard layout lacks into a focused entry", async () => {
        await render(<GtkEntry name="name" />);
        const name = screen.getByName("name");
        await userEvent.keyboard(name, "Zoë λ");
        expect(name).toHaveDisplayValue("Zoë λ");
    });

    it("types a doubled opening brace as a literal one", async () => {
        await render(<GtkEntry name="name" />);
        const name = screen.getByName("name");
        await userEvent.keyboard(name, "a{{b{{Enter}");
        expect(name).toHaveDisplayValue("a{b{Enter}");
    });

    it.each(["a{b", "a{Enter", "a{"])("rejects %s, with an unclosed brace, without typing", async (input) => {
        await render(<GtkEntry name="name" />);
        const name = screen.getByName("name");
        await expect(userEvent.keyboard(name, input)).rejects.toThrow();
        expect(name).toHaveDisplayValue("");
    });

    it("types the rest of a sequence into the editor its first key opened", async () => {
        await render(<TypeToEdit />);
        await userEvent.keyboard(screen.getByName("grid"), "abc");
        expect(await screen.findByName("editor")).toHaveDisplayValue("abc");
    });

    it.each(["type", "keyboard"] as const)(
        "enters the rest of a text with %s into the field that replaced the focused one",
        async (method) => {
            await render(<Block />);
            await userEvent[method](screen.getByName("block"), "# Plan");
            expect(screen.getByName("block")).toHaveDisplayValue("# Plan");
        },
    );

    it("gives keys to a key controller's own input method before its key handlers", async () => {
        const committed: string[] = [];
        const pressed: number[] = [];
        const inputMethod = new Gtk.IMMulticontext();

        inputMethod.on("commit", (text) => {
            committed.push(text);
        });

        await render(
            <GtkDrawingArea
                name="canvas"
                focusable
                contentWidth={100}
                contentHeight={100}
                controllers={
                    <GtkEventControllerKey
                        ref={(controller) => controller?.setImContext(inputMethod)}
                        onKeyPressed={(keyval) => {
                            pressed.push(keyval);

                            return Gdk.EVENT_STOP;
                        }}
                    />
                }
            />,
        );

        const canvas = screen.getByName("canvas");
        inputMethod.setClientWidget(canvas);
        await userEvent.keyboard(canvas, "hi{Enter}");
        expect(committed).toEqual(["h", "i"]);
        expect(pressed).toEqual([Gdk.KEY_Return]);
    });

    it.each(editableFields)("deletes one character with Backspace in a focused %s", async (_name, element) => {
        await render(element);
        await userEvent.type(editableField(), "grace");
        await userEvent.keyboard("{Backspace}");
        expect(editableField()).toHaveDisplayValue("grac");
    });

    it.each(editableFields)("leaves the text of a focused %s unselected after a key", async (_name, element) => {
        await render(element);
        await userEvent.type(editableField(), "grace");
        await userEvent.keyboard("{Enter}");
        await userEvent.type(editableField(), "@example.com");
        expect(editableField()).toHaveDisplayValue("grace@example.com");
    });
});

describe("keyboard event delivery", () => {
    it("sends keys for a widget that cannot take focus to the window's focus widget", async () => {
        const onKey = vi.fn(() => true);

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton name="settings" label="Settings" />
                <GtkBox name="windows" controllers={<GtkEventControllerKey onKeyPressed={onKey} />}>
                    <GtkLabel label="Editor" />
                </GtkBox>
            </GtkBox>,
        );

        const settings = screen.getByName("settings");
        settings.grabFocus();
        await userEvent.keyboard(screen.getByName("windows"), "{Escape}");
        expect(settings).toHaveFocus();
        expect(onKey).not.toHaveBeenCalled();
    });

    it("runs a window's capture-phase controllers before the application's accelerators", async () => {
        const order: string[] = [];

        await render(
            <AdwApplication
                applicationId="org.gtkx.capturebeforeaccels"
                flags={Gio.ApplicationFlags.NON_UNIQUE}
                actionAccels={[{ detailedActionName: "win.panel", accels: ["<Control>j"] }]}
            >
                <AdwApplicationWindow
                    title="Order"
                    actions={<GSimpleAction name="panel" onActivate={() => order.push("accelerator")} />}
                    controllers={
                        <>
                            <GtkEventControllerKey
                                propagationPhase={Gtk.PropagationPhase.CAPTURE}
                                onKeyPressed={(keyval) => {
                                    order.push(`capture ${Gdk.keyvalName(keyval) ?? ""}`);

                                    return Gdk.EVENT_PROPAGATE;
                                }}
                            />
                            <GtkShortcutController propagationPhase={Gtk.PropagationPhase.CAPTURE}>
                                <GtkShortcut
                                    trigger={<GtkShortcutTrigger accelerator="<Control>j" />}
                                    action={
                                        <GtkCallbackAction
                                            callback={() => {
                                                order.push("local shortcut");

                                                return false;
                                            }}
                                        />
                                    }
                                />
                            </GtkShortcutController>
                        </>
                    }
                >
                    <GtkEntry name="field" />
                </AdwApplicationWindow>
            </AdwApplication>,
            { container: rootElement },
        );

        await userEvent.keyboard(await screen.findByName("field"), "{Control>}j{/Control}");
        expect(order).toEqual(["capture Control_L", "local shortcut", "capture j", "accelerator"]);
    });

    it("emits a key controller's modifiers signal before a key whose modifiers differ from the last", async () => {
        const events: string[] = [];

        await render(
            <GtkDrawingArea
                name="canvas"
                focusable
                contentWidth={100}
                contentHeight={100}
                controllers={
                    <GtkEventControllerKey
                        onModifiers={(state) => {
                            events.push(`modifiers ${state}`);

                            return false;
                        }}
                        onKeyPressed={(keyval, _keycode, state) => {
                            events.push(`pressed ${Gdk.keyvalName(keyval) ?? ""} ${state}`);

                            return Gdk.EVENT_PROPAGATE;
                        }}
                        onKeyReleased={(keyval, _keycode, state) => {
                            events.push(`released ${Gdk.keyvalName(keyval) ?? ""} ${state}`);
                        }}
                    />
                }
            />,
        );

        await userEvent.keyboard(screen.getByName("canvas"), "{Control>}a{/Control}b");

        expect(events).toEqual([
            "pressed Control_L 0",
            "modifiers 4",
            "pressed a 4",
            "released a 4",
            "released Control_L 4",
            "modifiers 0",
            "pressed b 0",
            "released b 0",
        ]);
    });

    it("lets key and shortcut handlers read each key's modifiers with getCurrentEventState()", async () => {
        const events: string[] = [];
        const keys = createRef<Gtk.EventControllerKey>();
        const shortcuts = createRef<Gtk.ShortcutController>();

        const record = (name: string, state: number, self: Gtk.EventController | null): void => {
            events.push(`${name} ${state} ${self?.getCurrentEventState() ?? "none"}`);
        };

        await render(
            <GtkDrawingArea
                name="canvas"
                focusable
                contentWidth={100}
                contentHeight={100}
                controllers={
                    <>
                        <GtkEventControllerKey
                            ref={keys}
                            onModifiers={(state, self) => {
                                record("modifiers", state, self);

                                return false;
                            }}
                            onKeyPressed={(keyval, _keycode, state, self) => {
                                record(`pressed ${Gdk.keyvalName(keyval) ?? ""}`, state, self);

                                return Gdk.EVENT_PROPAGATE;
                            }}
                            onKeyReleased={(keyval, _keycode, state, self) => {
                                record(`released ${Gdk.keyvalName(keyval) ?? ""}`, state, self);
                            }}
                        />
                        <GtkShortcutController ref={shortcuts}>
                            <GtkShortcut
                                trigger={<GtkShortcutTrigger accelerator="<Control>b" />}
                                action={
                                    <GtkCallbackAction
                                        callback={() => {
                                            record("shortcut", Gdk.ModifierType.CONTROL_MASK, shortcuts.current);

                                            return true;
                                        }}
                                    />
                                }
                            />
                        </GtkShortcutController>
                    </>
                }
            />,
        );

        await userEvent.keyboard(screen.getByName("canvas"), "{Control>}ab{/Control}");

        expect(events).toEqual([
            "pressed Control_L 0 0",
            "modifiers 4 4",
            "pressed a 4 4",
            "released a 4 4",
            "shortcut 4 4",
            "released b 4 4",
            "released Control_L 4 4",
        ]);

        expect([keys.current?.getCurrentEventState(), shortcuts.current?.getCurrentEventState()]).toEqual([0, 0]);
    });

    it("stops a key's release at the controller that handled its press", async () => {
        const events: string[] = [];

        const recorder = (name: string, isHandled: boolean) => (
            <GtkEventControllerKey
                onKeyPressed={(keyval) => {
                    events.push(`${name} pressed ${Gdk.keyvalName(keyval) ?? ""}`);

                    return isHandled && keyval === Gdk.KEY_a;
                }}
                onKeyReleased={(keyval) => {
                    events.push(`${name} released ${Gdk.keyvalName(keyval) ?? ""}`);
                }}
            />
        );

        await render(
            <GtkBox controllers={recorder("box", false)}>
                <GtkDrawingArea name="area" focusable controllers={recorder("area", true)} />
            </GtkBox>,
        );

        await userEvent.keyboard(screen.getByName("area"), "ab");

        expect(events).toEqual([
            "area pressed a",
            "area released a",
            "area pressed b",
            "box pressed b",
            "area released b",
            "box released b",
        ]);
    });

    it("gives key controllers the key's keycode and the key event", async () => {
        const events: string[] = [];

        await render(
            <GtkDrawingArea
                name="area"
                focusable
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(keyval, keycode, _state, self) => {
                            const event = self.getCurrentEvent();

                            events.push(
                                `${Gdk.keyvalName(keyval) ?? ""} ${String(keycode)} ${event instanceof Gdk.KeyEvent ? String(event.getKeycode()) : "no event"}`,
                            );

                            return false;
                        }}
                    />
                }
            />,
        );

        await userEvent.keyboard(screen.getByName("area"), "{Control>}a{/Control}");
        expect(events).toEqual(["Control_L 37 37", "a 38 38"]);
    });

    it("gives capture-phase and ancestor key controllers the key event GDK builds for each key", async () => {
        const events: string[] = [];

        const recorder = (name: string, propagationPhase = Gtk.PropagationPhase.BUBBLE) => (
            <GtkEventControllerKey
                key={name}
                propagationPhase={propagationPhase}
                onKeyPressed={(keyval, keycode, state, self) => {
                    events.push(
                        `${name} ${Gdk.keyvalName(keyval) ?? ""} ${keycode} ${state} ${describeKeyEvent(self)}`,
                    );

                    return false;
                }}
            />
        );

        await render(
            <GtkBox controllers={[recorder("box capture", Gtk.PropagationPhase.CAPTURE), recorder("box")]}>
                <GtkDrawingArea name="area" focusable />
            </GtkBox>,
        );

        await userEvent.keyboard(screen.getByName("area"), "{Control>}a{/Control}");

        expect(events).toEqual([
            "box capture Control_L 37 0 press Control_L 37 0 modifier keyboard state 0 group 0",
            "box Control_L 37 0 press Control_L 37 0 modifier keyboard state 0 group 0",
            "box capture a 38 4 press a 38 4 key keyboard state 4 group 0",
            "box a 38 4 press a 38 4 key keyboard state 4 group 0",
        ]);
    });

    it("gives key controllers the key event while they emit modifiers and key-released", async () => {
        const events: string[] = [];

        await render(
            <GtkDrawingArea
                name="area"
                focusable
                controllers={
                    <GtkEventControllerKey
                        onModifiers={(state, self) => {
                            events.push(`modifiers ${state} ${describeKeyEvent(self)}`);

                            return false;
                        }}
                        onKeyReleased={(keyval, keycode, state, self) => {
                            events.push(
                                `released ${Gdk.keyvalName(keyval) ?? ""} ${keycode} ${state} ${describeKeyEvent(self)}`,
                            );
                        }}
                    />
                }
            />,
        );

        await userEvent.keyboard(screen.getByName("area"), "{Control>}a{/Control}b");

        expect(events).toEqual([
            "modifiers 4 press a 38 4 key keyboard state 4 group 0",
            "released a 38 4 release a 38 4 key keyboard state 4 group 0",
            "released Control_L 37 4 release Control_L 37 4 modifier keyboard state 4 group 0",
            "modifiers 0 press b 56 0 key keyboard state 0 group 0",
            "released b 56 0 release b 56 0 key keyboard state 0 group 0",
        ]);
    });

    it("gives key controllers the key event of a modifier held across keyboard calls", async () => {
        const events: string[] = [];

        await render(
            <GtkDrawingArea
                name="area"
                focusable
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(keyval, keycode, state, self) => {
                            events.push(
                                `pressed ${Gdk.keyvalName(keyval) ?? ""} ${keycode} ${state} ${describeKeyEvent(self)}`,
                            );

                            return false;
                        }}
                        onKeyReleased={(keyval, keycode, state, self) => {
                            events.push(
                                `released ${Gdk.keyvalName(keyval) ?? ""} ${keycode} ${state} ${describeKeyEvent(self)}`,
                            );
                        }}
                    />
                }
            />,
        );

        const area = screen.getByName("area");
        await userEvent.keyboard(area, "{Control>}");
        await userEvent.keyboard(area, "a{/Control}");

        expect(events).toEqual([
            "pressed Control_L 37 0 press Control_L 37 0 modifier keyboard state 0 group 0",
            "pressed a 38 4 press a 38 4 key keyboard state 4 group 0",
            "released a 38 4 release a 38 4 key keyboard state 4 group 0",
            "released Control_L 37 4 release Control_L 37 4 modifier keyboard state 4 group 0",
        ]);
    });

    it("gives key controllers no current event once their handlers return", async () => {
        const controller = createRef<Gtk.EventControllerKey>();
        const during: (Gdk.Event | null)[] = [];

        await render(
            <GtkDrawingArea
                name="area"
                focusable
                controllers={
                    <GtkEventControllerKey
                        ref={controller}
                        onKeyPressed={(_keyval, _keycode, _state, self) => {
                            during.push(self.getCurrentEvent());

                            return false;
                        }}
                    />
                }
            />,
        );

        await userEvent.keyboard(screen.getByName("area"), "a");
        expect(during).toEqual([expect.any(Gdk.KeyEvent)]);
        expect(controller.current?.getCurrentEvent()).toBeNull();
        expect(controller.current?.getCurrentEventDevice()).toBeNull();
    });

    describe.skipIf(future.v3RealKeyEvents)("without future.v3RealKeyEvents", () => {
        it("gives key controllers keycode 0 and no event for a key the layout does not type with the held modifiers", async () => {
            const events: string[] = [];

            await render(
                <GtkDrawingArea
                    name="area"
                    focusable
                    controllers={
                        <GtkEventControllerKey
                            onKeyPressed={(keyval, keycode, state, self) => {
                                events.push(
                                    `${Gdk.keyvalName(keyval) ?? ""} ${keycode} ${state} ${describeKeyEvent(self)}`,
                                );

                                return false;
                            }}
                        />
                    }
                />,
            );

            await userEvent.keyboard(screen.getByName("area"), "{Shift>}A{/Shift}A{Shift>}a{/Shift}λ");

            expect(events).toEqual([
                "Shift_L 50 0 press Shift_L 50 0 modifier keyboard state 0 group 0",
                "A 38 1 press A 38 1 key keyboard state 1 group 0",
                "A 0 0 no event",
                "Shift_L 50 0 press Shift_L 50 0 modifier keyboard state 0 group 0",
                "a 0 1 no event",
                "Greek_lambda 0 0 no event",
            ]);
        });
    });

    it("sends the release of a key that closed a dialog to the window that keeps the focus", async () => {
        const released: string[] = [];

        const onReleased = (name: string) => (keyval: number) => {
            released.push(`${name} ${Gdk.keyvalName(keyval) ?? ""}`);
        };

        await render(
            <GtkBox controllers={<GtkEventControllerKey onKeyReleased={onReleased("host")} />}>
                <GtkButton label="Host" />
                <AdwDialog title="Edit" onClosed={() => released.push("closed")}>
                    <GtkButton
                        name="inside"
                        label="Inside"
                        controllers={<GtkEventControllerKey onKeyReleased={onReleased("inside")} />}
                    />
                </AdwDialog>
            </GtkBox>,
        );

        const inside = await screen.findByName("inside");
        await waitFor(() => expect(inside.getMapped()).toBe(true));
        inside.grabFocus();
        await userEvent.keyboard("{Escape}");
        expect(released).toEqual(["closed", "host Escape"]);
    });

    it("presses and releases a key whose press removed the focused entry", async () => {
        await render(<Location />);
        await userEvent.type(screen.getByName("location"), "/tmp");
        await userEvent.keyboard("{Enter}");
        expect(screen.getByText("Opened /tmp")).toBeVisible();
    });

    it("stops a key's release at the controller that removes the focused entry", async () => {
        const box = createRef<Gtk.Box>();
        const entry = new Gtk.Entry();

        await render(
            <GtkBox
                ref={box}
                controllers={
                    <GtkEventControllerKey
                        propagationPhase={Gtk.PropagationPhase.CAPTURE}
                        onKeyReleased={() => box.current?.remove(entry)}
                    />
                }
            />,
        );

        box.current?.append(entry);
        await userEvent.keyboard(entry, "{Escape}");
        expect(entry).not.toBeRooted();
    });

    it("stops a key at a shortcut controller before key controllers it precedes", async () => {
        const events: string[] = [];

        await render(
            <GtkBox
                controllers={
                    <GtkShortcutController propagationPhase={Gtk.PropagationPhase.CAPTURE}>
                        <GtkShortcut
                            trigger={<GtkShortcutTrigger accelerator="<Control>a" />}
                            action={
                                <GtkCallbackAction
                                    callback={() => {
                                        events.push("shortcut");

                                        return true;
                                    }}
                                />
                            }
                        />
                    </GtkShortcutController>
                }
            >
                <GtkDrawingArea
                    name="area"
                    focusable
                    controllers={
                        <GtkEventControllerKey
                            onKeyPressed={(keyval, keycode, _state, self) => {
                                events.push(
                                    `pressed ${Gdk.keyvalName(keyval) ?? ""} ${keycode} ${describeKeyEvent(self)}`,
                                );

                                return false;
                            }}
                            onKeyReleased={(keyval, keycode, _state, self) => {
                                events.push(
                                    `released ${Gdk.keyvalName(keyval) ?? ""} ${keycode} ${describeKeyEvent(self)}`,
                                );
                            }}
                        />
                    }
                />
            </GtkBox>,
        );

        await userEvent.keyboard(screen.getByName("area"), "{Control>}a{/Control}");

        expect(events).toEqual([
            "pressed Control_L 37 press Control_L 37 0 modifier keyboard state 0 group 0",
            "shortcut",
            "released a 38 release a 38 4 key keyboard state 4 group 0",
            "released Control_L 37 release Control_L 37 4 modifier keyboard state 4 group 0",
        ]);
    });

    it("delivers each key's press and release to legacy controllers as GDK's key event, in GTK's order", async () => {
        const events: string[] = [];
        const areaLegacy = createRef<Gtk.EventControllerLegacy>();

        const legacy = (name: string, propagationPhase = Gtk.PropagationPhase.BUBBLE) => (
            <GtkEventControllerLegacy
                key={name}
                ref={name === "area" ? areaLegacy : undefined}
                propagationPhase={propagationPhase}
                onEvent={(event, self) => {
                    if (event instanceof Gdk.KeyEvent) {
                        events.push(`${name} ${describeLegacyKeyEvent(event, self)}`);
                    }

                    return false;
                }}
            />
        );

        await render(
            <GtkBox controllers={[legacy("box capture", Gtk.PropagationPhase.CAPTURE), legacy("box")]}>
                <GtkDrawingArea
                    name="area"
                    focusable
                    controllers={[
                        legacy("area"),
                        <GtkEventControllerKey
                            key="key"
                            onKeyPressed={(keyval) => {
                                events.push(`area key ${Gdk.keyvalName(keyval) ?? ""}`);

                                return false;
                            }}
                        />,
                    ]}
                />
            </GtkBox>,
        );

        await userEvent.keyboard(screen.getByName("area"), "{Control>}a{/Control}");

        expect(events).toEqual([
            "box capture press Control_L 37 0 modifier current 0",
            "area key Control_L",
            "area press Control_L 37 0 modifier current 0",
            "box press Control_L 37 0 modifier current 0",
            "box capture press a 38 4 key current 4",
            "area key a",
            "area press a 38 4 key current 4",
            "box press a 38 4 key current 4",
            "box capture release a 38 4 key current 4",
            "area release a 38 4 key current 4",
            "box release a 38 4 key current 4",
            "box capture release Control_L 37 4 modifier current 4",
            "area release Control_L 37 4 modifier current 4",
            "box release Control_L 37 4 modifier current 4",
        ]);

        expect(areaLegacy.current?.getCurrentEvent()).toBeNull();
    });

    it("stops a key's press or release at the legacy controller that handles it", async () => {
        const events: string[] = [];

        const legacy = (name: string, handledType: Gdk.EventType | null) => (
            <GtkEventControllerLegacy
                onEvent={(event) => {
                    if (!(event instanceof Gdk.KeyEvent)) {
                        return false;
                    }

                    const type = event.getEventType();
                    events.push(`${name} ${type === Gdk.EventType.KEY_PRESS ? "press" : "release"}`);

                    return type === handledType;
                }}
            />
        );

        await render(
            <GtkBox controllers={legacy("box", null)}>
                <GtkDrawingArea name="area" focusable controllers={legacy("area", Gdk.EventType.KEY_PRESS)} />
            </GtkBox>,
        );

        await userEvent.keyboard(screen.getByName("area"), "a");
        expect(events).toEqual(["area press", "area release", "box release"]);
    });

    it("delivers keys to legacy controllers through a second copy of the keyboard module in one process", async () => {
        const keys: string[] = [];

        const copy = await vi.importActual<typeof import("../src/user-event/keyboard.js")>(
            "../src/user-event/keyboard.ts?copy",
        );

        const { createInitialState } = await import("../src/user-event/state.js");

        await render(
            <GtkDrawingArea
                name="area"
                focusable
                controllers={
                    <GtkEventControllerLegacy
                        onEvent={(event) => {
                            if (event instanceof Gdk.KeyEvent && event.getEventType() === Gdk.EventType.KEY_PRESS) {
                                keys.push(Gdk.keyvalName(event.getKeyval()) ?? "");
                            }

                            return false;
                        }}
                    />
                }
            />,
        );

        await userEvent.keyboard(screen.getByName("area"), "a");
        await copy.keyboard(createInitialState(), screen.getByName("area"), "b");
        expect(keys).toEqual(["a", "b"]);
    });
});

describe("keyboard key names", () => {
    const lastKeyPressedBy = async (input: string): Promise<[number, number] | undefined> => {
        const pressed: [number, number][] = [];

        await render(
            <GtkButton
                name="capture"
                label="Capture"
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(pressedKeyval, _keycode, state) => {
                            pressed.push([pressedKeyval, state & Gtk.acceleratorGetDefaultModMask()]);

                            return Gdk.EVENT_STOP;
                        }}
                    />
                }
            />,
        );

        await userEvent.keyboard(screen.getByName("capture"), input);

        return pressed.at(-1);
    };

    it.each([
        ["{Super>}t{/Super}", Gdk.KEY_t, Gdk.ModifierType.SUPER_MASK],
        ["{Print}", Gdk.KEY_Print, 0],
        ["{PrintScreen}", Gdk.KEY_Print, 0],
        ["{Insert}", Gdk.KEY_Insert, 0],
        ["{ContextMenu}", Gdk.KEY_Menu, 0],
        ["{CapsLock}", Gdk.KEY_Caps_Lock, 0],
        ["{XF86AudioMute}", Gdk.KEY_AudioMute, 0],
    ])("presses %s", async (input, keyval, modifiers) => {
        expect(await lastKeyPressedBy(input)).toEqual([keyval, modifiers]);
    });

    describe.skipIf(future.v3RealKeyEvents)("without future.v3RealKeyEvents", () => {
        it.each([["{Hyper>}{F13}{/Hyper}", Gdk.KEY_F13, Gdk.ModifierType.HYPER_MASK]])(
            "presses %s",
            async (input, keyval, modifiers) => {
                expect(await lastKeyPressedBy(input)).toEqual([keyval, modifiers]);
            },
        );
    });

    it("presses a character typed while Super is held as a key", async () => {
        const pressed: [number, number][] = [];

        await render(
            <GtkBox
                controllers={
                    <GtkEventControllerKey
                        propagationPhase={Gtk.PropagationPhase.CAPTURE}
                        onKeyPressed={(keyval, _keycode, state) => {
                            pressed.push([keyval, state]);

                            return Gdk.EVENT_STOP;
                        }}
                    />
                }
            >
                <GtkEntry name="field" />
            </GtkBox>,
        );

        await userEvent.type(screen.getByName("field"), "{Super>}t{/Super}");

        expect(pressed).toEqual([
            [Gdk.KEY_Super_L, 0],
            [Gdk.KEY_t, Gdk.ModifierType.SUPER_MASK],
        ]);
    });
});

describe("keyboard mnemonics", () => {
    it.each(["{Alt>}r{/Alt}", "{Alt>}R{/Alt}", "{Alt>}{Shift>}r{/Shift}{/Alt}"])(
        "activates a native label's parent with %s",
        async (input) => {
            await render(
                <GtkBox>
                    <GtkEntry name="source" />
                    <GtkCheckButton name="remember">
                        <GtkLabel label="_Remember" useUnderline />
                    </GtkCheckButton>
                </GtkBox>,
            );

            const source = screen.getByName("source");
            await userEvent.click(source);
            await userEvent.keyboard(source, input);
            expect(screen.getByName("remember")).toBeChecked();
        },
    );

    it.each(["r", "{Control>}r{/Control}", "{Alt>}{Control>}r{/Control}{/Alt}", "{Alt>}x{/Alt}"])(
        "ignores a mnemonic when its key or modifiers do not match: %s",
        async (input) => {
            await render(
                <GtkBox>
                    <GtkEntry name="source" />
                    <GtkCheckButton name="remember" label="_Remember" useUnderline />
                </GtkBox>,
            );

            await userEvent.keyboard(screen.getByName("source"), input);
            expect(screen.getByName("remember")).not.toBeChecked();
        },
    );

    it("ignores hidden and insensitive mnemonic targets", async () => {
        await render(
            <GtkBox>
                <GtkEntry name="source" />
                <GtkCheckButton name="remember" label="_Remember" useUnderline />
                <GtkCheckButton name="disabled" label="_Remember disabled" useUnderline sensitive={false} />
                <GtkCheckButton label="_Remember hidden" useUnderline visible={false} />
            </GtkBox>,
        );

        await userEvent.keyboard(screen.getByName("source"), "{Alt>}r{/Alt}");
        expect(screen.getByName("remember")).toBeChecked();
        expect(screen.getByName("disabled")).not.toBeChecked();
    });

    it("cycles focus between duplicate mnemonics without activating either target", async () => {
        await render(
            <GtkBox>
                <GtkEntry name="source" />
                <GtkCheckButton name="first" label="_Remember first" useUnderline />
                <GtkCheckButton name="second" label="_Remember second" useUnderline />
            </GtkBox>,
        );

        const source = screen.getByName("source");
        await userEvent.click(source);
        await userEvent.keyboard(source, "{Alt>}r{/Alt}");
        const first = screen.getByName("first");
        const second = screen.getByName("second");
        const focused = first.hasFocus() ? first : second;
        const next = focused === first ? second : first;
        expect(focused).toHaveFocus();
        await userEvent.keyboard(source, "{Alt>}r{/Alt}");
        expect(next).toHaveFocus();
        await userEvent.keyboard(source, "{Alt>}r{/Alt}");
        expect(focused).toHaveFocus();
        expect(first).not.toBeChecked();
        expect(second).not.toBeChecked();
    });

    it("uses a shortcut controller's configured mnemonic modifier", async () => {
        await render(
            <GtkCheckButton
                name="remember"
                label="Remember"
                controllers={
                    <GtkShortcutController mnemonicModifiers={Gdk.ModifierType.CONTROL_MASK}>
                        <GtkShortcut
                            trigger={new Gtk.MnemonicTrigger({ keyval: Gdk.KEY_r })}
                            action={Gtk.MnemonicAction.get()}
                        />
                    </GtkShortcutController>
                }
            />,
        );

        const target = screen.getByName("remember");
        await userEvent.keyboard(target, "{Alt>}r{/Alt}");
        expect(target).not.toBeChecked();
        await userEvent.keyboard(target, "{Control>}r{/Control}");
        expect(target).toBeChecked();
    });

    it("rejects an unknown key without leaving the mnemonic modifier held", async () => {
        await render(<GtkCheckButton name="remember" label="_Remember" useUnderline />);
        const user = userEvent.setup();
        const target = screen.getByName("remember");
        await expect(user.keyboard(target, "{Alt>}{Unknown}{/Alt}")).rejects.toThrow();
        await user.keyboard(target, "r");
        expect(target).not.toBeChecked();
    });
});

describe("keyboard focus movement", () => {
    it("moves focus with Tab, Shift+Tab and arrow keys as the window's bindings do", async () => {
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkEntry name="name" />
                <GtkCheckButton name="subscribe" label="Subscribe" />
                <GtkButton name="submit" label="Submit" />
            </GtkBox>,
        );

        const name = screen.getByName("name");
        const subscribe = screen.getByName("subscribe");
        const submit = screen.getByName("submit");
        await userEvent.click(name);
        await userEvent.keyboard(name, "{Tab}");
        expect(subscribe).toHaveFocus();
        await userEvent.keyboard(subscribe, "{Tab}");
        expect(submit).toHaveFocus();
        await userEvent.keyboard(submit, "{Shift>}{Tab}{/Shift}");
        expect(subscribe).toHaveFocus();
        await userEvent.keyboard(subscribe, "{ArrowDown}");
        expect(submit).toHaveFocus();
        await userEvent.keyboard(submit, "{ArrowUp}");
        expect(subscribe).toHaveFocus();
    });

    it("follows focus through one key sequence on a common ancestor", async () => {
        await render(
            <GtkBox name="form" orientation={Gtk.Orientation.VERTICAL}>
                <GtkEntry name="first" />
                <GtkEntry name="second" />
                <GtkEntry name="third" />
            </GtkBox>,
        );

        await userEvent.click(screen.getByName("first"));
        await userEvent.keyboard(screen.getByName("form"), "{Tab}{Tab}");
        expect(screen.getByName("third")).toHaveFocus();
    });

    it("sends keys without a target to the focused widget of the active window", async () => {
        const activated: string[] = [];

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkEntry name="first" onActivate={() => activated.push("first")} />
                <GtkEntry name="second" onActivate={() => activated.push("second")} />
            </GtkBox>,
        );

        await userEvent.click(screen.getByName("first"));
        await userEvent.keyboard("{Tab}{Enter}");
        expect(screen.getByName("second")).toHaveFocus();
        expect(activated).toEqual(["second"]);
    });

    describe.skipIf(future.v3RealKeyEvents)("without future.v3RealKeyEvents", () => {
        it("sends keys without a target to the window when its focus widget is not mapped", async () => {
            let created = 0;
            let hiddenPresses = 0;
            const closedRef = createRef<Gtk.Button>();

            await render(
                <GtkBox
                    controllers={
                        <GtkShortcutController scope={Gtk.ShortcutScope.MANAGED}>
                            <GtkShortcut
                                trigger={Gtk.ShortcutTrigger.parseString("<Control>n")}
                                action={
                                    <GtkCallbackAction
                                        callback={() => {
                                            created++;

                                            return true;
                                        }}
                                    />
                                }
                            />
                        </GtkShortcutController>
                    }
                >
                    <GtkStack>
                        <GtkStackPage name="shown">
                            <GtkButton label="Shown" />
                        </GtkStackPage>
                        <GtkStackPage name="closed">
                            <GtkButton
                                ref={closedRef}
                                label="Closed"
                                controllers={
                                    <GtkEventControllerKey
                                        onKeyPressed={() => {
                                            hiddenPresses++;

                                            return true;
                                        }}
                                    />
                                }
                            />
                        </GtkStackPage>
                    </GtkStack>
                </GtkBox>,
            );

            const closed = closedRef.current;
            const window = closed?.getRoot();
            expect(window).toBeInstanceOf(Gtk.Window);

            if (window instanceof Gtk.Window) {
                window.setFocus(closed ?? null);
            }

            await userEvent.keyboard("{Control>}n{/Control}");
            expect(created).toBe(1);
            expect(hiddenPresses).toBe(0);
        });
    });

    it("sends later keys of one sequence to the widget focus moved to outside the target", async () => {
        const activated: string[] = [];

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton name="first" label="First" onClicked={() => activated.push("first")} />
                <GtkButton name="second" label="Second" onClicked={() => activated.push("second")} />
            </GtkBox>,
        );

        const first = screen.getByName("first");
        first.grabFocus();
        await userEvent.keyboard(first, "{ArrowDown}{Enter}");
        expect(screen.getByName("second")).toHaveFocus();
        expect(activated).toEqual(["second"]);
    });

    it.each(["{Enter}", "{Space}"])("clicks a focused button when %s is released", async (input) => {
        let clicks = 0;

        await render(
            <GtkButton
                name="apply"
                label="Apply"
                onClicked={() => {
                    clicks++;
                }}
            />,
        );

        const apply = screen.getByName("apply");
        apply.grabFocus();
        await userEvent.keyboard(apply, input);
        expect(clicks).toBe(1);
    });

    it.each(["{Enter}", "{Space}"])(
        "activates the target rather than the window's focus widget when %s is pressed",
        async (input) => {
            const activated: string[] = [];

            await render(
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkEntry name="greeting" onActivate={() => activated.push("greeting")} />
                    <GtkSwitch name="toggle" />
                </GtkBox>,
            );

            await userEvent.click(screen.getByName("greeting"));
            const toggle = screen.getByName("toggle");
            await userEvent.keyboard(toggle, input);
            expect(toggle).toHaveFocus();
            expect(toggle instanceof Gtk.Switch && toggle.getActive()).toBe(true);
            expect(activated).toEqual([]);
        },
    );

    it("focuses an entry that delegates its focus to its text before pressing keys", async () => {
        const activated: string[] = [];

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkSearchEntry name="search" text="Ada" onActivate={() => activated.push("search")} />
                <GtkButton name="other" label="Other" onClicked={() => activated.push("other")} />
            </GtkBox>,
        );

        screen.getByName("other").grabFocus();
        const search = screen.getByName("search");
        await userEvent.keyboard(search, "{Enter}");
        expect(search).toHaveFocus();
        expect(activated).toEqual(["search"]);
    });

    it("starts editing an editable label with Enter and types into it", async () => {
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton label="Add" />
                <GtkEditableLabel name="cue" defaultText="Hello" />
            </GtkBox>,
        );

        const cue = screen.getByName("cue", { as: Gtk.EditableLabel });
        await userEvent.keyboard(cue, "{Enter}");
        expect(cue.getEditing()).toBe(true);
        await userEvent.keyboard(cue, "Intro{Enter}");
        expect(cue.getEditing()).toBe(false);
        expect(cue.getText()).toBe("Intro");
    });

    it("opens a menu button that passes its focus to its button when Enter is pressed on it", async () => {
        const activated: string[] = [];

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton name="other" label="Other" onClicked={() => activated.push("other")} />
                <GtkMenuButton
                    name="due"
                    label="Set date"
                    popover={
                        <GtkPopover>
                            <GtkLabel label="Calendar" />
                        </GtkPopover>
                    }
                />
            </GtkBox>,
        );

        screen.getByName("other").grabFocus();
        const due = screen.getByName("due", { as: Gtk.MenuButton });
        await userEvent.keyboard(due, "{Enter}");
        expect(due.getActive()).toBe(true);
        expect(activated).toEqual([]);
    });

    it("keeps a text view's Tab and Return as text instead of moving focus", async () => {
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkTextView name="notes" />
                <GtkButton name="after" label="After" />
            </GtkBox>,
        );

        const notes = screen.getByName("notes", { as: Gtk.TextView });
        await userEvent.click(notes);
        await userEvent.keyboard(notes, "{Tab}{Enter}");
        const buffer = notes.getBuffer();
        expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), true)).toBe("\t\n");
        expect(notes).toHaveFocus();
    });

    it("presses keys in a source view like a text view, without key controllers that need a real event", async () => {
        const criticals = await collectCriticals(async () => {
            await render(<GtkSourceView name="code" />);
            const code = screen.getByName("code", { as: GtkSource.View });
            await userEvent.click(code);
            await userEvent.keyboard(code, "{Tab}{Control>}{/Control}{Enter}");
            const buffer = code.getBuffer();
            expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), true)).toBe("\t\n");
        });

        expect(criticals).toEqual([]);
    });
});

describe("keyboard on GTK's own widgets", () => {
    it.each(["{Space}", "{Enter}"])("selects a color chooser swatch with %s", async (input) => {
        await render(<GtkColorChooserWidget name="chooser" useAlpha={false} />);
        const chooser = screen.getByName("chooser", { as: Gtk.ColorChooserWidget });
        await userEvent.keyboard(screen.getByRole(Gtk.AccessibleRole.RADIO, { name: "Red" }), input);
        expect(chooser.getRgba().toString()).toBe("rgb(224,27,36)");
    });

    it("keeps keys from a search entry's capture widget without a real event", async () => {
        const criticals = await collectCriticals(async () => {
            await render(
                <GtkBox name="page" orientation={Gtk.Orientation.VERTICAL}>
                    <GtkSearchEntry name="search" />
                    <GtkButton name="other" label="Other" />
                </GtkBox>,
            );

            screen
                .getByName("search", { as: Gtk.SearchEntry })
                .setKeyCaptureWidget(screen.getByName("page", { as: Gtk.Box }));

            await userEvent.keyboard(screen.getByName("other"), "a");
        });

        expect(criticals).toEqual([]);
    });

    it("keeps keys from the capture widget of a search entry beside it without a real event", async () => {
        const criticals = await collectCriticals(async () => {
            await render(
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkSearchEntry name="search" />
                    <GtkBox name="page">
                        <GtkButton name="other" label="Other" />
                    </GtkBox>
                </GtkBox>,
            );

            screen
                .getByName("search", { as: Gtk.SearchEntry })
                .setKeyCaptureWidget(screen.getByName("page", { as: Gtk.Box }));

            await userEvent.keyboard(screen.getByName("other"), "a");
        });

        expect(criticals).toEqual([]);
    });

    it("keeps keys from a search bar's capture widget without a real event", async () => {
        const search = createRef<Gtk.SearchEntry>();

        const criticals = await collectCriticals(async () => {
            await render(
                <GtkBox name="page" orientation={Gtk.Orientation.VERTICAL}>
                    <GtkSearchBar name="bar">
                        <GtkSearchEntry ref={search} />
                    </GtkSearchBar>
                    <GtkButton name="other" label="Other" />
                </GtkBox>,
            );

            const bar = screen.getByName("bar", { as: Gtk.SearchBar });
            expect(search.current).toBeInstanceOf(Gtk.SearchEntry);

            if (search.current) {
                bar.connectEntry(search.current);
            }

            bar.setKeyCaptureWidget(screen.getByName("page", { as: Gtk.Box }));
            await userEvent.keyboard(screen.getByName("other"), "a");
        });

        expect(criticals).toEqual([]);
    });

    it("presses keys in a file chooser without its key forwarding", async () => {
        const criticals = await collectCriticals(async () => {
            await render(<GtkFileChooserWidget name="files" />);
            await userEvent.keyboard(screen.getByName("files"), "a");
        });

        expect(criticals).toEqual([]);
    });

    it("presses keys in a font dialog without its key forwarding", async () => {
        const criticals = await collectCriticals(async () => {
            await render(<GtkFontDialogButton dialog={new Gtk.FontDialog()} />);
            await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON));
            await userEvent.keyboard("{Control}{ArrowDown}");
        });

        expect(criticals).toEqual([]);
    });

    it("presses keys in a combo box's popup without its key forwarding", async () => {
        const criticals = await collectCriticals(async () => {
            await render(<GtkComboBoxText name="size" />);
            const size = screen.getByName("size", { as: Gtk.ComboBoxText });
            size.appendText("Small");
            size.appendText("Large");
            size.popup();
            const popup = size.getLastChild();
            expect(popup).toBeInstanceOf(Gtk.Popover);

            if (popup) {
                await userEvent.keyboard(popup, "{ArrowUp}");
            }
        });

        expect(criticals).toEqual([]);
    });

    it("presses keys in a web view without its key handling, which needs a real event", async () => {
        const criticals = await collectCriticals(async () => {
            await render(<WebKitWebView name="page" />);
            await userEvent.keyboard(screen.getByName("page"), "a");
        });

        expect(criticals).toEqual([]);
    });

    it("presses keys in a tree view without its interactive search forwarding", async () => {
        const criticals = await collectCriticals(async () => {
            await render(<GtkTreeView name="tree" />);
            const tree = screen.getByName("tree");
            tree.grabFocus();
            await userEvent.keyboard(tree, "a");
        });

        expect(criticals).toEqual([]);
    });

    it.runIf(future.v3UseGlitter && future.v3RealKeyEvents)(
        "starts a search in the GtkEntry of a search bar from its capture widget",
        async () => {
            const field = createRef<Gtk.Entry>();

            await render(
                <GtkBox name="page" orientation={Gtk.Orientation.VERTICAL}>
                    <GtkSearchBar name="bar">
                        <GtkEntry ref={field} name="field" />
                    </GtkSearchBar>
                    <GtkButton name="other" label="Other" />
                </GtkBox>,
            );

            const bar = screen.getByName("bar", { as: Gtk.SearchBar });
            expect(field.current).toBeInstanceOf(Gtk.Entry);

            if (field.current) {
                bar.connectEntry(field.current);
            }

            bar.setKeyCaptureWidget(screen.getByName("page", { as: Gtk.Box }));
            const criticals = await collectCriticals(() => userEvent.keyboard(screen.getByName("other"), "a"));
            expect(criticals).toEqual([]);
            expect(bar.getSearchMode()).toBe(true);
            expect(screen.getByName("field", { as: Gtk.Entry })).toHaveDisplayValue("a");
        },
    );
});

describe("keyboard in a tree view's interactive search", () => {
    const renderTree = async (): Promise<Gtk.TreeView> => {
        const model = Gtk.ListStore.new([GObject.TYPE_STRING]);

        for (const word of ["alpha", "alpine", "beta"]) {
            const value = new GObject.Value();
            value.init(GObject.TYPE_STRING);
            value.setString(word);
            model.setValue(model.append(), 0, value);
        }

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkEntry name="search" />
                <GtkTreeView name="tree" model={model} searchColumn={0} />
            </GtkBox>,
        );

        return screen.getByName("tree", { as: Gtk.TreeView });
    };

    it.runIf(future.v3UseGlitter)(
        "opens the search popover of a tree view with a column without a GTK critical",
        async () => {
            const tree = await renderTree();
            const column = new Gtk.TreeViewColumn();
            const cell = new Gtk.CellRendererText();
            column.packStart(cell, true);
            column.addAttribute(cell, "text", 0);
            tree.appendColumn(column);
            const criticals = await collectCriticals(() => userEvent.keyboard(tree, "{Control>}f{/Control}"));
            expect(criticals).toEqual([]);
        },
    );

    it("moves between the matches in the search popover without its key forwarding", async () => {
        const tree = await renderTree();
        await userEvent.keyboard(tree, "{Control>}f{/Control}");
        const criticals = await collectCriticals(() => userEvent.keyboard("al{Control}{ArrowDown}"));
        expect(tree.getCursor()[0]?.toString()).toBe("1");
        expect(criticals).toEqual([]);
    });

    it("moves between the matches in the tree view's own entry without its key forwarding", async () => {
        const tree = await renderTree();
        const search = screen.getByName("search", { as: Gtk.Entry });
        tree.setSearchEntry(search);
        const criticals = await collectCriticals(() => userEvent.keyboard(search, "al{Control}{ArrowDown}{Escape}"));
        expect(tree.getCursor()[0]?.toString()).toBe("1");
        expect(search).toHaveDisplayValue("al");
        expect(criticals).toEqual([]);
    });
});

describe("keyboard in dialogs and windows that are opening", () => {
    const Opener = ({ children }: { children: (isOpen: boolean, close: () => void) => ReactNode }) => {
        const [isOpen, setOpen] = useState(false);

        return (
            <AdwWindow title="Main" defaultWidth={600} defaultHeight={400}>
                <GtkBox>
                    <GtkEntry name="opener" onActivate={() => setOpen(true)} />
                    {children(isOpen, () => setOpen(false))}
                </GtkBox>
            </AdwWindow>
        );
    };

    const open = (): void => {
        flushSync(() => {
            screen.getByName("opener", { as: Gtk.Entry }).emit("activate");
        });
    };

    it.each([
        ["a floating dialog", Adw.DialogPresentationMode.FLOATING],
        ["a bottom sheet", Adw.DialogPresentationMode.BOTTOM_SHEET],
    ])("closes %s with Escape", async (_name, presentationMode) => {
        const onClosed = vi.fn();

        await render(
            <Opener>
                {(isOpen, close) =>
                    isOpen && (
                        <AdwDialog
                            presentationMode={presentationMode}
                            onClosed={() => {
                                onClosed();
                                close();
                            }}
                        >
                            <GtkEntry />
                        </AdwDialog>
                    )
                }
            </Opener>,
            { container: rootElement },
        );

        open();
        await userEvent.keyboard("{Escape}");
        expect(onClosed).toHaveBeenCalledOnce();
    });

    it("closes a dialog that an Activity boundary shows again with Escape", async () => {
        const onClosed = vi.fn();
        const dialog = createRef<Adw.Dialog>();

        const App = ({ isShown }: { isShown: boolean }) => (
            <Opener>
                {(isOpen, close) => (
                    <Activity mode={isShown || isOpen ? "visible" : "hidden"}>
                        <AdwDialog
                            ref={dialog}
                            onClosed={() => {
                                onClosed();
                                close();
                            }}
                        >
                            <GtkEntry />
                        </AdwDialog>
                    </Activity>
                )}
            </Opener>
        );

        const { rerender } = await render(<App isShown />, { container: rootElement });
        const shown = dialog.current;
        await waitFor(() => expect(shown?.getChild()?.getMapped()).toBe(true));
        await rerender(<App isShown={false} />);
        await waitFor(() => expect(shown?.getMapped()).toBe(false));
        open();
        await userEvent.keyboard("{Escape}");
        expect(onClosed).toHaveBeenCalledOnce();
    });

    it("closes the upper of two dialogs with Escape", async () => {
        const closed: string[] = [];

        await render(
            <Opener>
                {(isOpen, close) => (
                    <>
                        <AdwDialog title="Lower" onClosed={() => closed.push("lower")}>
                            <GtkButton name="lower" label="Lower" />
                        </AdwDialog>
                        {isOpen && (
                            <AdwDialog
                                title="Upper"
                                onClosed={() => {
                                    closed.push("upper");
                                    close();
                                }}
                            >
                                <GtkEntry />
                            </AdwDialog>
                        )}
                    </>
                )}
            </Opener>,
            { container: rootElement },
        );

        await waitFor(() => expect(screen.getByName("lower")).toHaveFocus());
        open();
        await userEvent.keyboard("{Escape}");
        expect(closed).toEqual(["upper"]);
    });

    it("types into a modal window", async () => {
        await render(
            <Opener>
                {(isOpen) =>
                    isOpen && (
                        <GtkWindow modal>
                            <GtkEntry name="inside" />
                        </GtkWindow>
                    )
                }
            </Opener>,
            { container: rootElement },
        );

        open();
        await userEvent.keyboard("ab");
        expect(screen.getByName("inside")).toHaveDisplayValue("ab");
        expect(screen.getByName("opener")).toHaveDisplayValue("");
    });

    it("types the text after a key that opens a dialog into the dialog", async () => {
        await render(
            <Opener>
                {(isOpen) =>
                    isOpen && (
                        <AdwDialog>
                            <GtkEntry name="inside" />
                        </AdwDialog>
                    )
                }
            </Opener>,
            { container: rootElement },
        );

        await userEvent.type(screen.getByName("opener"), "a{Enter}bc");
        expect(screen.getByName("opener")).toHaveDisplayValue("a");
        expect(screen.getByName("inside")).toHaveDisplayValue("bc");
    });

    it("sends keys to the window of an open dialog that lost its focus", async () => {
        const pressed: string[] = [];

        await render(
            <AdwWindow
                name="main"
                defaultWidth={600}
                defaultHeight={400}
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(keyval) => {
                            pressed.push(Gdk.keyvalName(keyval) ?? "");

                            return false;
                        }}
                    />
                }
            >
                <AdwDialog>
                    <GtkEntry name="inside" />
                </AdwDialog>
            </AdwWindow>,
            { container: rootElement },
        );

        const inside = screen.getByName("inside", { as: Gtk.Entry });
        await waitFor(() => expect(inside.getFirstChild()).toHaveFocus());
        screen.getByName("main", { as: Gtk.Window }).setFocus(null);
        await userEvent.keyboard("{F5}");
        expect(pressed).toEqual(["F5"]);
    });
});

describe("keyboard in popovers", () => {
    it("sends keys to an open popover that holds no focus widget, as its grab does", async () => {
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkEntry name="anchor" />
                <GtkMenuButton
                    name="menu"
                    label="Menu"
                    popover={
                        <GtkPopover>
                            <GtkLabel name="content" label="Content" />
                        </GtkPopover>
                    }
                />
            </GtkBox>,
        );

        const anchor = screen.getByName("anchor");
        await userEvent.keyboard(anchor, "a");
        screen.getByName("menu", { as: Gtk.MenuButton }).popup();
        const content = await screen.findByName("content");
        await userEvent.keyboard("{Escape}");
        expect(content).not.toBeVisible();
        expect(anchor).toHaveDisplayValue("a");
    });

    it("searches the window for an open popover no more than once for each press and release", async () => {
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton name="focused" label="Focused" />
                <GtkLabel name="beside" label="Beside" />
            </GtkBox>,
        );

        const focused = screen.getByName("focused");
        const beside = screen.getByName("beside");
        const visits = vi.spyOn(Gtk.Widget.prototype, "getFirstChild");
        await userEvent.keyboard(focused, "{ArrowDown}".repeat(5));
        const count = visits.mock.contexts.filter((widget) => widget === beside).length;
        visits.mockRestore();
        expect(count).toBeLessThanOrEqual(future.v3RealKeyEvents ? 0 : 10);
    });

    it("closes an open popover with Escape before an enclosing dialog handles it", async () => {
        let closedDialogs = 0;

        await render(
            <AdwDialog
                title="Edit"
                onClosed={() => {
                    closedDialogs++;
                }}
            >
                <GtkMenuButton
                    label="Color"
                    popover={
                        <GtkPopover>
                            <GtkButton name="blue" label="Blue" />
                        </GtkPopover>
                    }
                />
            </AdwDialog>,
        );

        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Color" }));
        const blue = await screen.findByName("blue");
        await userEvent.keyboard(blue, "{Escape}");
        expect(blue).not.toBeVisible();
        expect(screen.getByRole(Gtk.AccessibleRole.DIALOG, { name: "Edit" })).toBeVisible();
        expect(closedDialogs).toBe(0);
    });

    it("hides a source view's completion with Escape and chooses a proposal with the arrow keys and Enter", async () => {
        await render(<GtkSourceView name="code" vexpand />);
        const code = screen.getByName("code", { as: GtkSource.View });
        const completion = code.getCompletion();
        completion.selectOnShow = true;
        completion.addProvider(new WordProvider());
        await userEvent.click(code);
        completion.show();
        const second = await screen.findByText("second");
        await userEvent.keyboard(code, "{Escape}");
        expect(second).not.toBeVisible();
        await userEvent.keyboard(code, "{Enter}");
        completion.show();
        expect(await screen.findByText("second")).toBeVisible();
        await userEvent.keyboard(code, "{ArrowDown}{Enter}");
        const buffer = code.getBuffer();
        expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), true)).toBe("\nsecond");
    });
});
