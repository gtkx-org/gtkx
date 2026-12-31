/// <reference types="@gtkx/react/env" />
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { AdwSidebar, AdwSidebarItem, AdwSidebarSection } from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkButton,
    GtkCallbackAction,
    GtkDrawingArea,
    GtkEntry,
    GtkEventControllerKey,
    GtkSearchEntry,
    GtkShortcut,
    GtkShortcutController,
    GtkStack,
    GtkStackPage,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { GtkSourceView } from "@gtkx/jsx/gtksource";
import { useProperty } from "@gtkx/react";
import { cleanup, render, screen, userEvent } from "@gtkx/testing";
import { createRef } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";

const describeKey = (keyval: number, state: Gdk.ModifierType): string =>
    `${Gdk.keyvalName(keyval) ?? ""} ${state & Gtk.acceleratorGetDefaultModMask()}`;

const renderKeyPad = async (events: string[]): Promise<Gtk.Widget> => {
    await render(
        <GtkDrawingArea
            name="pad"
            focusable
            controllers={
                <GtkEventControllerKey
                    onKeyPressed={(keyval, _keycode, state) => {
                        events.push(`press ${describeKey(keyval, state)}`);

                        return Gdk.EVENT_STOP;
                    }}
                    onKeyReleased={(keyval, _keycode, state) => {
                        events.push(`release ${describeKey(keyval, state)}`);
                    }}
                />
            }
        />,
    );

    return screen.getByName("pad");
};

const getKeyboard = (): Gdk.Device => {
    const keyboard = Gdk.Display.getDefault()?.getDefaultSeat()?.getKeyboard();

    if (!keyboard) {
        throw new Error("The display has no keyboard");
    }

    return keyboard;
};

const DeleteButton = () => {
    const modifiers = useProperty(getKeyboard(), "modifierState");

    return <GtkButton label={modifiers & Gdk.ModifierType.SHIFT_MASK ? "Delete Permanently" : "Move to Trash"} />;
};

describe.runIf(future.v3RealKeyEvents)("tab under future.v3RealKeyEvents", () => {
    it("types a tab in a text view, which keeps the focus", async () => {
        await render(
            <GtkBox>
                <GtkTextView name="notes" />
                <GtkButton label="Save" />
            </GtkBox>,
        );

        const notes = screen.getByName("notes", { as: Gtk.TextView });
        notes.grabFocus();
        await userEvent.tab(notes);
        expect(notes).toHaveFocus();
        expect(notes).toHaveDisplayValue("\t");
    });

    it("presses and releases Tab, between a press and a release of Shift when it is held", async () => {
        const events: string[] = [];
        const pad = await renderKeyPad(events);
        pad.grabFocus();
        await userEvent.tab(pad);
        await userEvent.tab(pad, { isShiftHeld: true });

        expect(events).toEqual([
            "press Tab 0",
            "release Tab 0",
            "press Shift_L 0",
            "press ISO_Left_Tab 1",
            "release ISO_Left_Tab 1",
            "release Shift_L 1",
        ]);
    });

    it("moves the focus on from the widget that has it, whichever widget it is given", async () => {
        await render(
            <GtkBox>
                <GtkButton name="first" label="First" />
                <GtkButton name="second" label="Second" />
                <GtkButton name="third" label="Third" />
            </GtkBox>,
        );

        screen.getByName("first").grabFocus();
        await userEvent.tab(screen.getByName("third"));
        expect(screen.getByName("second")).toHaveFocus();
    });
});

describe.runIf(future.v3RealKeyEvents)("the keyboard's modifiers under future.v3RealKeyEvents", () => {
    it("reports a modifier to a component from its press to its release", async () => {
        await render(<DeleteButton />);
        await userEvent.keyboard("{Shift>}");
        expect(screen.getByText("Delete Permanently")).toBeVisible();
        await userEvent.keyboard("{/Shift}");
        expect(screen.getByText("Move to Trash")).toBeVisible();
    });

    it("reports every held modifier, and changes after the key that changes it", async () => {
        const keyboard = getKeyboard();
        const states: Gdk.ModifierType[][] = [];

        await render(
            <GtkDrawingArea
                name="pad"
                focusable
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(_keyval, _keycode, state) => {
                            states.push([state, keyboard.modifierState, keyboard.getModifierState()]);

                            return Gdk.EVENT_STOP;
                        }}
                    />
                }
            />,
        );

        const { SHIFT_MASK, CONTROL_MASK } = Gdk.ModifierType;
        await userEvent.keyboard(screen.getByName("pad"), "{Shift>}{Control>}a{/Shift}b{/Control}c");

        expect(states).toEqual(
            [0, SHIFT_MASK, SHIFT_MASK | CONTROL_MASK, CONTROL_MASK, 0].map((state) => [state, state, state]),
        );
    });

    it("reports the modifiers of the instance that pressed the last key", async () => {
        const keyboard = getKeyboard();
        await render(<GtkEntry name="field" />);
        const user = userEvent.setup();
        await user.keyboard("{Shift>}");
        await userEvent.keyboard("{Control>}");
        expect(keyboard.modifierState).toBe(Gdk.ModifierType.CONTROL_MASK);
        await user.keyboard("a");
        expect(keyboard.modifierState).toBe(Gdk.ModifierType.SHIFT_MASK);
    });

    it("reports none after the cleanup of a test that held one", async () => {
        const keyboard = getKeyboard();
        await render(<GtkEntry name="field" />);
        await userEvent.keyboard("{Shift>}");
        await cleanup();
        expect(keyboard.modifierState).toBe(0);
    });
});

describe.runIf(future.v3RealKeyEvents)("keyboard under future.v3RealKeyEvents", () => {
    it.each(["{Shift>}a{/Shift}", "A"])("presses %s as Shift and the Shift level of the a key", async (input) => {
        const events: string[] = [];
        const pad = await renderKeyPad(events);
        await userEvent.keyboard(pad, `${input}b`);

        expect(events).toEqual([
            "press Shift_L 0",
            "press A 1",
            "release A 1",
            "release Shift_L 1",
            "press b 0",
            "release b 0",
        ]);
    });

    it("leaves Shift held by a Shift key pressed while a key that needs Shift is down", async () => {
        const events: string[] = [];
        const pad = await renderKeyPad(events);
        await userEvent.keyboard(pad, "{A>}{Shift>}{/A}b{/Shift}");

        expect(events).toEqual([
            "press Shift_L 0",
            "press A 1",
            "press Shift_L 1",
            "release A 1",
            "press B 1",
            "release B 1",
            "release Shift_L 1",
        ]);
    });

    it("presses Tab held with Shift as the Shift level of the Tab key", async () => {
        const events: string[] = [];
        const pad = await renderKeyPad(events);
        await userEvent.keyboard(pad, "{Shift>}{Tab}{/Shift}");

        expect(events).toEqual([
            "press Shift_L 0",
            "press ISO_Left_Tab 1",
            "release ISO_Left_Tab 1",
            "release Shift_L 1",
        ]);
    });

    it("types the Shift level of a key pressed while Shift is held", async () => {
        await render(<GtkEntry name="field" />);
        const field = screen.getByName("field", { as: Gtk.Entry });
        await userEvent.keyboard(field, "{Shift>}a{/Shift}b");
        expect(field.getText()).toBe("Ab");
    });

    it.each(["a{F13}", "a\n"])(
        "rejects %j, with a key the keyboard layout lacks, before sending any key",
        async (input) => {
            const events: string[] = [];
            const pad = await renderKeyPad(events);
            await expect(userEvent.keyboard(pad, input)).rejects.toThrow();
            expect(events).toEqual([]);
        },
    );

    it("commits a character the keyboard layout lacks to the input method", async () => {
        await render(<GtkEntry name="field" />);
        const field = screen.getByName("field", { as: Gtk.Entry });
        await userEvent.keyboard(field, "aλ");
        expect(field.getText()).toBe("aλ");
    });

    it("rejects a character the keyboard layout lacks when the focus widget has no input method", async () => {
        const events: string[] = [];
        const pad = await renderKeyPad(events);
        await expect(userEvent.keyboard(pad, "λ")).rejects.toThrow();
        expect(events).toEqual([]);
    });

    it("gives key controllers GTK's event for the key, with its keycode and time", async () => {
        const keys: [boolean, boolean][] = [];

        await render(
            <GtkDrawingArea
                name="pad"
                focusable
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(_keyval, keycode, _state, self) => {
                            keys.push([keycode > 0, (self.getCurrentEvent()?.getTime() ?? 0) > 0]);

                            return Gdk.EVENT_STOP;
                        }}
                    />
                }
            />,
        );

        await userEvent.keyboard(screen.getByName("pad"), "a");
        expect(keys).toEqual([[true, true]]);
    });

    it("forwards a key from a key controller to another widget", async () => {
        const targetRef = createRef<Gtk.Button>();
        const forwarded: boolean[] = [];
        const received: string[] = [];

        await render(
            <GtkBox>
                <GtkButton
                    name="source"
                    label="Source"
                    controllers={
                        <GtkEventControllerKey
                            onKeyPressed={(_keyval, _keycode, _state, self) => {
                                const target = targetRef.current;

                                if (target !== null) {
                                    forwarded.push(self.forward(target));
                                }

                                return Gdk.EVENT_STOP;
                            }}
                        />
                    }
                />
                <GtkButton
                    ref={targetRef}
                    label="Target"
                    controllers={
                        <GtkEventControllerKey
                            onKeyPressed={(keyval, _keycode, state) => {
                                received.push(describeKey(keyval, state));

                                return Gdk.EVENT_STOP;
                            }}
                        />
                    }
                />
            </GtkBox>,
        );

        await userEvent.keyboard(screen.getByName("source"), "q");
        expect(forwarded).toEqual([true]);
        expect(received).toEqual(["q 0"]);
    });

    it("gives a search entry the keys its key capture widget receives", async () => {
        await render(
            <GtkBox name="page" orientation={Gtk.Orientation.VERTICAL}>
                <GtkSearchEntry name="search" />
                <GtkButton name="other" label="Other" />
            </GtkBox>,
        );

        const search = screen.getByName("search", { as: Gtk.SearchEntry });
        search.setKeyCaptureWidget(screen.getByName("page", { as: Gtk.Box }));
        await userEvent.keyboard(screen.getByName("other"), "x");
        expect(search.getText()).toBe("x");
    });

    it("indents a new line in a source view with auto-indent", async () => {
        await render(<GtkSourceView name="code" autoIndent />);
        const code = screen.getByName("code", { as: GtkSource.View });
        await userEvent.keyboard(code, "    x{Enter}");
        const buffer = code.getBuffer();
        expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), true)).toBe("    x\n    ");
    });

    it("runs no window shortcut for a key while the focus widget is not mapped", async () => {
        let created = 0;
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
                        <GtkButton ref={closedRef} label="Closed" />
                    </GtkStackPage>
                </GtkStack>
            </GtkBox>,
        );

        const closed = closedRef.current;
        const window = closed?.getRoot();

        if (window instanceof Gtk.Window) {
            window.setFocus(closed ?? null);
        }

        await userEvent.keyboard("{Control>}n{/Control}");
        expect(created).toBe(0);
    });

    it("continues a press through the widgets it started on after a handler moves the focus", async () => {
        const buttonRef = createRef<Gtk.Button>();
        const sidebarRef = createRef<Adw.Sidebar>();
        let boxShortcuts = 0;

        await render(
            <GtkBox
                orientation={Gtk.Orientation.VERTICAL}
                controllers={
                    <GtkShortcutController>
                        <GtkShortcut
                            trigger={Gtk.ShortcutTrigger.parseString("Return")}
                            action={
                                <GtkCallbackAction
                                    callback={() => {
                                        boxShortcuts++;

                                        return true;
                                    }}
                                />
                            }
                        />
                    </GtkShortcutController>
                }
            >
                <AdwSidebar ref={sidebarRef} mode={Adw.SidebarMode.PAGE} selected={0}>
                    <AdwSidebarSection>
                        <AdwSidebarItem title="Navigate" />
                    </AdwSidebarSection>
                </AdwSidebar>
                <GtkButton ref={buttonRef} label="Run" />
            </GtkBox>,
        );

        const row = await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Navigate", as: Gtk.ListBoxRow });
        const controller = new Gtk.ShortcutController();

        controller.addShortcut(
            Gtk.Shortcut.new(
                Gtk.ShortcutTrigger.parseString("Return"),
                Gtk.CallbackAction.new(() => {
                    sidebarRef.current?.setVisible(false);
                    buttonRef.current?.grabFocus();

                    return false;
                }),
            ),
        );

        row.addController(controller);
        row.grabFocus();
        await userEvent.keyboard(row, "{Enter}");
        expect(boxShortcuts).toBe(1);
    });
});
