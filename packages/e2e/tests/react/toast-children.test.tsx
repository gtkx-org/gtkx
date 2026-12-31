import type * as Adw from "@gtkx/gi/adw";
import type { AdwToastProps } from "@gtkx/jsx/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesWindow,
    AdwToast,
    AdwToastOverlay,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitForElementToBeRemoved, within } from "@gtkx/testing";
import { Activity, createRef, type ReactNode, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const HOSTS: [string, (toasts: ReactNode) => ReactNode][] = [
    [
        "AdwToastOverlay",
        (toasts) => (
            <AdwToastOverlay>
                <GtkLabel label="Content" />
                {toasts}
            </AdwToastOverlay>
        ),
    ],
    [
        "AdwPreferencesDialog",
        (toasts) => (
            <AdwPreferencesDialog>
                <AdwPreferencesPage title="General">
                    <AdwPreferencesGroup title="Content" />
                </AdwPreferencesPage>
                {toasts}
            </AdwPreferencesDialog>
        ),
    ],
    [
        "AdwPreferencesWindow",
        (toasts) => (
            <AdwPreferencesWindow>
                <AdwPreferencesPage title="General">
                    <AdwPreferencesGroup title="Content" />
                </AdwPreferencesPage>
                {toasts}
            </AdwPreferencesWindow>
        ),
    ],
];

const clickButton = async (name: string): Promise<void> => {
    await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name }));
};

const closeToast = async (): Promise<void> => {
    const toast = await screen.findByRole(Gtk.AccessibleRole.ALERT);
    const [closeButton] = within(toast).getAllByRole(Gtk.AccessibleRole.BUTTON).slice(-1);

    if (closeButton === undefined) {
        throw new Error("The toast has no close button");
    }

    await userEvent.click(closeButton);
};

const expectToLeave = async (text: string): Promise<void> => {
    if (screen.queryByText(text) !== null) {
        await waitForElementToBeRemoved(() => screen.queryByText(text));
    }
};

describe.each(HOSTS)("Toasts in %s", (_name, host) => {
    it("shows a toast that follows its props and leaves with its element", async () => {
        const onDismissed = vi.fn<() => void>();
        const { rerender } = await render(host(null));
        await rerender(host(<AdwToast title="Deleted notes: 1" timeout={0} onDismissed={onDismissed} />));
        expect(await screen.findByText("Deleted notes: 1")).toBeVisible();
        await rerender(host(<AdwToast title="Deleted notes: 2" timeout={0} onDismissed={onDismissed} />));
        expect(screen.getByText("Deleted notes: 2")).toBeVisible();
        expect(screen.queryByText("Deleted notes: 1")).toBeNull();
        await rerender(host(null));
        await expectToLeave("Deleted notes: 2");
        expect(screen.getByText("Content")).toBeVisible();
        expect(onDismissed).not.toHaveBeenCalled();
    });

    it("reports a toast that the user closes", async () => {
        const onDismissed = vi.fn<() => void>();
        await render(host(<AdwToast title="Saved" timeout={0} onDismissed={onDismissed} />));
        await screen.findByText("Saved");
        await closeToast();
        await expectToLeave("Saved");
        expect(onDismissed).toHaveBeenCalledOnce();
    });
});

describe("Toasts as children", () => {
    const overlay = (toasts: ReactNode) => (
        <AdwToastOverlay>
            <GtkLabel label="Content" />
            {toasts}
        </AdwToastOverlay>
    );

    it("counts deleted notes in one toast, which leaves when the notes are restored", async () => {
        const onForget = vi.fn<() => void>();

        const Notes = () => {
            const [deleted, setDeleted] = useState<string[]>([]);

            return (
                <AdwToastOverlay>
                    <GtkButton
                        label="Delete"
                        onClicked={() => setDeleted((ids) => [...ids, `note-${ids.length}`])}
                        halign={Gtk.Align.CENTER}
                        valign={Gtk.Align.START}
                    />
                    {deleted.length > 0 && (
                        <AdwToast
                            title={`Deleted notes: ${deleted.length}`}
                            buttonLabel="Undo"
                            timeout={0}
                            onButtonClicked={() => setDeleted([])}
                            onDismissed={onForget}
                        />
                    )}
                </AdwToastOverlay>
            );
        };

        await render(<Notes />);
        await clickButton("Delete");
        await clickButton("Delete");
        expect(await screen.findByText("Deleted notes: 2")).toBeVisible();
        await clickButton("Undo");
        await expectToLeave("Deleted notes: 2");
        expect(onForget).not.toHaveBeenCalled();
        await clickButton("Delete");
        expect(await screen.findByText("Deleted notes: 1")).toBeVisible();
    });

    it("reports a toast whose time is up", async () => {
        const { promise, resolve } = Promise.withResolvers<void>();

        const page = (toast: ReactNode) => (
            <AdwToastOverlay heightRequest={300}>
                <GtkLabel label="Content" valign={Gtk.Align.START} />
                {toast}
            </AdwToastOverlay>
        );

        const { rerender } = await render(page(null));
        await userEvent.hover(screen.getByText("Content"));
        await rerender(page(<AdwToast title="Saved" timeout={1} onDismissed={() => resolve()} />));
        await expect(promise).resolves.toBeUndefined();
        await expectToLeave("Saved");
    });

    it("reports a toast that the app dismisses", async () => {
        const toast = createRef<Adw.Toast>();
        const onDismissed = vi.fn<() => void>();
        await render(overlay(<AdwToast ref={toast} title="Saved" timeout={0} onDismissed={onDismissed} />));
        await act(() => toast.current?.dismiss());
        expect(onDismissed).toHaveBeenCalledOnce();
    });

    it("shows the next toast once the one before it is removed", async () => {
        const toasts = (titles: string[]) => titles.map((title) => <AdwToast key={title} title={title} timeout={0} />);
        const { rerender } = await render(overlay(toasts(["First", "Second", "Third"])));
        expect(await screen.findByText("First")).toBeVisible();
        expect(screen.queryByText("Second")).toBeNull();
        await rerender(overlay(toasts(["Third", "First"])));
        expect(screen.getByText("First")).toBeVisible();
        await rerender(overlay(toasts(["Third"])));
        expect(await screen.findByText("Third")).toBeVisible();
        await expectToLeave("First");
    });

    it("shows an element as the title, and the title again without it", async () => {
        const toast = (props: AdwToastProps) => overlay(<AdwToast title="Note deleted" timeout={0} {...props} />);
        const { rerender } = await render(toast({ customTitle: <GtkLabel label="Custom" /> }));
        expect(await screen.findByText("Custom")).toBeVisible();
        expect(screen.queryByText("Note deleted")).toBeNull();
        await rerender(toast({ title: "Notes deleted", customTitle: <GtkLabel label="Customized" /> }));
        expect(screen.getByText("Customized")).toBeVisible();
        await rerender(toast({ title: "Notes deleted" }));
        expect(await screen.findByText("Notes deleted")).toBeVisible();
        expect(screen.queryByText("Customized")).toBeNull();
    });

    it("takes a toast away while an Activity hides it", async () => {
        const onDismissed = vi.fn<() => void>();

        const hideable = (mode: "hidden" | "visible") =>
            overlay(
                <Activity mode={mode}>
                    <AdwToast title="Saved" timeout={0} onDismissed={onDismissed} />
                </Activity>,
            );

        const { rerender } = await render(hideable("visible"));
        expect(await screen.findByText("Saved")).toBeVisible();
        await rerender(hideable("hidden"));
        await expectToLeave("Saved");
        await rerender(hideable("visible"));
        expect(await screen.findByText("Saved")).toBeVisible();
        expect(onDismissed).not.toHaveBeenCalled();
    });

    it("removes an overlay with its toasts", async () => {
        const onDismissed = vi.fn<() => void>();

        const page = (isShown: boolean) => (
            <GtkBox>
                {isShown &&
                    overlay(
                        ["First", "Second"].map((title) => (
                            <AdwToast key={title} title={title} timeout={0} onDismissed={onDismissed} />
                        )),
                    )}
            </GtkBox>
        );

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(page(true));
            await screen.findByText("First");
            await rerender(page(false));
        });

        expect(criticals).toEqual([]);
        expect(onDismissed).not.toHaveBeenCalled();
    });
});
