/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkEntry, GtkGestureDrag, GtkLabel, GtkWindow } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";

type Helper = (text: Gtk.Entry) => Promise<void>;

const note = createRef<Gtk.Window>();

const activatingHelpers: [name: string, helper: Helper][] = [
    ["click", (text) => userEvent.click(text)],
    ["click by touch", (text) => userEvent.click(text, { pointerType: "touch" })],
    ["a press of pointer", (text) => userEvent.pointer(text, "[MouseLeft>]")],
    ["drag", () => userEvent.drag(screen.getByText("Resting"), 5, 0)],
    ["type", (text) => userEvent.type(text, "a")],
    ["paste", (text) => userEvent.paste(text, "a")],
    ["keyboard with a widget", (text) => userEvent.keyboard(text, "a")],
];

const otherHelpers: [name: string, helper: Helper][] = [
    ["hover", (text) => userEvent.hover(text)],
    ["a click in the active window", () => userEvent.click(screen.getByLabelText("Search"))],
];

const NoteWindow = (): ReactNode => {
    const [isActive, setIsActive] = useState(false);

    return (
        <GtkWindow ref={note} title="Note" onNotifyIsActive={setIsActive}>
            <GtkBox orientation={Gtk.Orientation.VERTICAL} controllers={<GtkGestureDrag onDragBegin={() => {}} />}>
                <GtkEntry accessibleLabel="Text" />
                <GtkLabel label={isActive ? "Editing" : "Resting"} />
            </GtkBox>
        </GtkWindow>
    );
};

const ListWindow = (): ReactNode => (
    <GtkWindow title="List">
        <GtkBox>
            <GtkButton label="Show note" onClicked={() => note.current?.present()} />
            <GtkEntry accessibleLabel="Search" />
        </GtkBox>
    </GtkWindow>
);

const renderNoteBehindList = async () => {
    const { rerender } = await render(<NoteWindow key="note" />, { container: rootElement });
    await rerender([<NoteWindow key="note" />, <ListWindow key="list" />]);
    await screen.findByText("Resting");

    return {
        text: screen.getByLabelText<Gtk.Entry>("Text"),
        search: screen.getByLabelText<Gtk.Entry>("Search"),
    };
};

describe("userEvent - activation of windows", () => {
    it.each(activatingHelpers)("activates the window that %s acts in, under the flag", async (_name, helper) => {
        const { text } = await renderNoteBehindList();
        await helper(text);
        expect(note.current?.isActive()).toBe(future.v3WindowActivation);
        expect(screen.queryByText("Editing") !== null).toBe(future.v3WindowActivation);
    });

    it.each(otherHelpers)("leaves another window inactive after %s", async (_name, helper) => {
        const { text } = await renderNoteBehindList();
        await helper(text);
        expect(note.current?.isActive()).toBe(false);
    });

    it("sends keys to an open window that a click handler presents, under the flag", async () => {
        const { text, search } = await renderNoteBehindList();
        await userEvent.click(screen.getByText("Show note"));
        expect(note.current?.isActive()).toBe(future.v3WindowActivation);
        expect(text.getPlatformState(Gtk.AccessiblePlatformState.FOCUSED)).toBe(future.v3WindowActivation);
        await userEvent.keyboard("milk");
        expect([text.text, search.text.length > 0]).toEqual([future.v3WindowActivation ? "milk" : "", false]);
    });

    it("sends keys to an open window that the test presents, under the flag", async () => {
        const { text } = await renderNoteBehindList();
        await userEvent.click(screen.getByLabelText("Search"));
        note.current?.present();
        await userEvent.keyboard("milk");
        expect(text.text).toBe(future.v3WindowActivation ? "milk" : "");
    });

    it("activates the window that is presented last, under the flag", async () => {
        await renderNoteBehindList();
        const list = screen.getByRole<Gtk.Window>(Gtk.AccessibleRole.WINDOW, { name: "List" });
        note.current?.present();
        list.present();
        note.current?.present();
        list.present();
        await userEvent.keyboard("{Shift}");
        expect([note.current?.isActive(), list.isActive()]).toEqual([false, true]);
    });
});
