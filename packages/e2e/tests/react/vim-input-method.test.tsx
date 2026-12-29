import type * as GtkSource from "@gtkx/gi/gtksource";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkEventControllerKey, GtkWindow } from "@gtkx/jsx/gtk";
import { GtkSourceView, GtkSourceVimIMContext } from "@gtkx/jsx/gtksource";
import { rootElement } from "@gtkx/react";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const inputMethod = createRef<GtkSource.VimIMContext>();

const getEditor = (): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.TEXT_BOX);

const Editor = ({ isVim = true }: { isVim?: boolean }): ReactNode => (
    <GtkSourceView
        controllers={
            isVim && (
                <GtkEventControllerKey propagationPhase={Gtk.PropagationPhase.CAPTURE}>
                    <GtkSourceVimIMContext ref={inputMethod} />
                </GtkEventControllerKey>
            )
        }
    />
);

describe.each([
    { state: "with its command bar open", keys: ":w", commandBar: ":w" },
    { state: "after a command", keys: ":w{Enter}", commandBar: "" },
])("a Vim input method removed $state", ({ keys, commandBar }) => {
    const type = async (): Promise<void> => {
        await userEvent.keyboard(getEditor(), keys);
        expect(inputMethod.current?.getCommandBarText()).toBe(commandBar);
    };

    it("leaves with its view, and the next view takes keys", async () => {
        const { rerender } = await render(<Editor key="first" />);
        await type();
        const criticals = await collectCriticals(() => rerender(<Editor key="second" />));
        expect(criticals).toEqual([]);
        await userEvent.keyboard(getEditor(), "itext");
        expect(getEditor()).toHaveDisplayValue("text");
    });

    it("leaves a view that stays, which takes keys without it", async () => {
        const { rerender } = await render(<Editor />);
        await type();
        const criticals = await collectCriticals(() => rerender(<Editor isVim={false} />));
        expect(criticals).toEqual([]);
        await userEvent.keyboard(getEditor(), "text");
        expect(getEditor()).toHaveDisplayValue("text");
    });

    it("leaves after GTK closed the window of its view", async () => {
        const window = createRef<Gtk.Window>();

        const { unmount } = await render(
            <GtkWindow ref={window}>
                <Editor />
            </GtkWindow>,
            { container: rootElement },
        );

        await type();

        const criticals = await collectCriticals(async () => {
            await act(() => window.current?.close());
            await unmount();
        });

        expect(criticals).toEqual([]);
    });
});
