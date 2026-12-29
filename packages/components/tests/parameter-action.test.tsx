import type { ReactNode } from "react";
import { ParameterAction } from "@gtkx/components";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { GMenu, GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkBox, GtkButton, GtkMenuButton } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, expectTypeOf, it } from "vitest";

const renderWithAction = (action: ReactNode, content: ReactNode) =>
    render(<GtkBox actionGroups={<GSimpleActionGroup prefix="note" actions={action} />}>{content}</GtkBox>);

describe("ParameterAction", () => {
    it("receives the string a button passes as its target", async () => {
        const opened: string[] = [];

        await renderWithAction(
            <ParameterAction
                name="open"
                parameterType="s"
                onActivate={(name) => {
                    expectTypeOf(name).toEqualTypeOf<string>();
                    opened.push(name);
                }}
            />,
            <GtkButton label="Open" actionName="note.open" actionTarget={GLib.Variant.newString("todo.md")} />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open" }));
        expect(opened).toEqual(["todo.md"]);
    });

    it("receives the number a menu item passes as its target", async () => {
        const timers: number[] = [];

        await renderWithAction(
            <ParameterAction
                name="start-timer"
                parameterType="u"
                onActivate={(seconds) => {
                    expectTypeOf(seconds).toEqualTypeOf<number>();
                    timers.push(seconds * 1000);
                }}
            />,
            <GtkMenuButton
                label="Timer"
                menuModel={
                    <GMenu
                        items={[
                            { label: "Five Minutes", action: "note.start-timer", target: GLib.Variant.newUint32(300) },
                        ]}
                    />
                }
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Timer" }));
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Five Minutes" }));
        expect(timers).toEqual([300_000]);
    });

    it("unpacks a tuple and calls the handler of the last render", async () => {
        const moves: string[] = [];

        const draw = (list: string): ReactNode => (
            <GtkBox
                actionGroups={
                    <GSimpleActionGroup
                        prefix="note"
                        actions={
                            <ParameterAction
                                name="move"
                                parameterType="(is)"
                                onActivate={(target) => {
                                    expectTypeOf(target).toEqualTypeOf<[number, string]>();
                                    moves.push(`${list} ${target.join(" ")}`);
                                }}
                            />
                        }
                    />
                }
            >
                <GtkButton
                    label="Move"
                    actionName="note.move"
                    actionTarget={new GLib.Variant("(is)", [2, "todo.md"])}
                />
            </GtkBox>
        );

        const { rerender } = await render(draw("Inbox"));
        await rerender(draw("Archive"));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Move" }));
        expect(moves).toEqual(["Archive 2 todo.md"]);
    });

    it("greys out its button while it is disabled", async () => {
        await renderWithAction(
            <ParameterAction name="open" parameterType="s" enabled={false} />,
            <GtkButton label="Open" actionName="note.open" actionTarget={GLib.Variant.newString("todo.md")} />,
        );

        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Open" })).toBeDisabled();
    });
});
