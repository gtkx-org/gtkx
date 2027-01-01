import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwBottomSheet, AdwDialog, AdwNavigationPage, AdwNavigationSplitView, AdwWindow } from "@gtkx/jsx/adw";
import { GtkButton, GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";

const nameEntry = <GtkEntry placeholderText="Name" />;

const inWindow = (content: ReactNode): ReactNode => (
    <AdwWindow defaultWidth={800} defaultHeight={600}>
        {content}
    </AdwWindow>
);

const typeName = async (): Promise<void> => {
    const entry = screen.getByPlaceholderText("Name", { as: Gtk.Entry });
    await userEvent.type(entry, "Ada Lovelace");
    entry.setPosition(3);
    expect(entry.getFirstChild()).toHaveFocus();
};

const expectKeptCursor = async (): Promise<void> => {
    const entry = screen.getByPlaceholderText("Name");

    await waitFor(() => {
        expect(entry.getFirstChild()).toHaveFocus();
    });

    expect(entry).not.toHaveSelection();
    await userEvent.keyboard(" King");
    expect(entry).toHaveDisplayValue("Ada King Lovelace");
};

describe.runIf(future.v3UseGlitter)("a text field that gets the focus back", () => {
    it("keeps its cursor when a dialog closes", async () => {
        const app = (isOpen: boolean): ReactNode =>
            inWindow(
                <>
                    {nameEntry}
                    {isOpen && (
                        <AdwDialog>
                            <GtkButton label="In the dialog" />
                        </AdwDialog>
                    )}
                </>,
            );

        const { rerender } = await render(app(false));
        await typeName();
        await rerender(app(true));

        await waitFor(() => {
            expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "In the dialog" })).toHaveFocus();
        });

        await rerender(app(false));
        await expectKeptCursor();
    });

    it("keeps its cursor when a split view collapses around it", async () => {
        const app = (isCollapsed: boolean): ReactNode =>
            inWindow(
                <AdwNavigationSplitView
                    collapsed={isCollapsed}
                    showContent
                    sidebar={
                        <AdwNavigationPage title="Sidebar">
                            <GtkLabel label="Sidebar" />
                        </AdwNavigationPage>
                    }
                >
                    <AdwNavigationPage title="Content">{nameEntry}</AdwNavigationPage>
                </AdwNavigationSplitView>,
            );

        const { rerender } = await render(app(false));
        await typeName();
        await rerender(app(true));
        await expectKeptCursor();
    });
});

describe.runIf(future.v3UseGlitter)("a bottom sheet", () => {
    it("takes the focus while it is open", async () => {
        const app = (isOpen: boolean): ReactNode =>
            inWindow(
                <AdwBottomSheet open={isOpen} sheet={<GtkButton label="In the sheet" />}>
                    {nameEntry}
                </AdwBottomSheet>,
            );

        const { rerender } = await render(app(false));
        await typeName();
        await rerender(app(true));

        await waitFor(() => {
            expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "In the sheet" })).toHaveFocus();
        });

        await rerender(app(false));
        await expectKeptCursor();
    });
});
