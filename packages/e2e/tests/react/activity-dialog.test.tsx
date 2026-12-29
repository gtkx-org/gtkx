import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwDialog, AdwWindow } from "@gtkx/jsx/adw";
import { GtkEntry, GtkLabel, GtkWindow } from "@gtkx/jsx/gtk";
import { flushSync, rootElement } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { Activity, createRef, type ReactNode, useImperativeHandle, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type HostProps = { children: ReactNode };

type DialogCase = {
    name: string;
    Host: (props: HostProps) => ReactNode;
    presentationMode?: Adw.DialogPresentationMode;
};

const AdwaitaHost = ({ children }: HostProps) => (
    <AdwWindow defaultWidth={800} defaultHeight={600}>
        <GtkLabel label="Under" />
        {children}
    </AdwWindow>
);

const PlainHost = ({ children }: HostProps) => (
    <GtkWindow defaultWidth={800} defaultHeight={600}>
        <GtkLabel label="Under" />
        {children}
    </GtkWindow>
);

const cases: DialogCase[] = [
    { name: "a floating dialog", Host: AdwaitaHost },
    { name: "a bottom sheet", Host: AdwaitaHost, presentationMode: Adw.DialogPresentationMode.BOTTOM_SHEET },
    { name: "a dialog in a window of its own", Host: PlainHost },
];

const findFocusedText = async (): Promise<Gtk.Widget> => {
    const entry = await screen.findByPlaceholderText("Text");

    await waitFor(() => {
        expect(entry.getFirstChild()).toHaveFocus();
    });

    return entry;
};

describe.each(cases)("$name that an Activity boundary shows again", ({ Host, presentationMode }) => {
    it("takes the focus and closes on Escape", async () => {
        const dialog = createRef<Adw.Dialog>();
        const onClosed = vi.fn();

        const App = ({ isShown }: { isShown: boolean }) => {
            const [isOpen, setOpen] = useState(true);

            return (
                <Host>
                    <Activity mode={isShown ? "visible" : "hidden"}>
                        {isOpen && (
                            <AdwDialog
                                ref={dialog}
                                presentationMode={presentationMode}
                                onClosed={() => {
                                    onClosed();
                                    setOpen(false);
                                }}
                            >
                                <GtkEntry placeholderText="Text" />
                            </AdwDialog>
                        )}
                    </Activity>
                </Host>
            );
        };

        const { rerender } = await render(<App isShown />, { container: rootElement });
        const entry = await findFocusedText();
        const shown = dialog.current;

        const criticals = await collectCriticals(async () => {
            await rerender(<App isShown={false} />);

            await waitFor(() => {
                expect(shown?.getMapped()).toBe(false);
            });

            expect(onClosed).not.toHaveBeenCalled();
            await rerender(<App isShown />);
            expect(await findFocusedText()).toBe(entry);
            await userEvent.keyboard("Typed");
            expect(entry).toHaveDisplayValue("Typed");
            await userEvent.keyboard("{Escape}");

            await waitFor(() => {
                expect(entry.getMapped()).toBe(false);
            });
        });

        expect(onClosed).toHaveBeenCalledOnce();
        expect(criticals).toEqual([]);
    });

    it("opens when the boundary hid it before it had opened", async () => {
        const setShown = createRef<(isShown: boolean) => void>();

        const App = () => {
            const [isShown, set] = useState(false);
            useImperativeHandle(setShown, () => set);

            return (
                <Host>
                    <Activity mode={isShown ? "visible" : "hidden"}>
                        <AdwDialog presentationMode={presentationMode}>
                            <GtkEntry placeholderText="Text" />
                        </AdwDialog>
                    </Activity>
                </Host>
            );
        };

        await render(<App />, { container: rootElement });

        await act(() => {
            flushSync(() => setShown.current?.(true));
            flushSync(() => setShown.current?.(false));
        });

        await act(() => setShown.current?.(true));
        expect(await findFocusedText()).toBeVisible();
    });
});

it("destroys the window of a hidden dialog that React removes", async () => {
    const App = ({ isShown, isRendered }: { isShown: boolean; isRendered: boolean }) => (
        <PlainHost>
            <Activity mode={isShown ? "visible" : "hidden"}>{isRendered && <AdwDialog title="Hidden" />}</Activity>
        </PlainHost>
    );

    const { rerender } = await render(<App isShown isRendered />, { container: rootElement });

    const titles = () =>
        Gtk.Window.listToplevels().map((toplevel) => toplevel instanceof Gtk.Window && toplevel.getTitle());

    expect(titles()).toContain("Hidden");
    await rerender(<App isShown={false} isRendered />);
    await rerender(<App isShown={false} isRendered={false} />);
    expect(titles()).not.toContain("Hidden");
});
