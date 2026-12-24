import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { ListView } from "@gtkx/components";
import {
    AdwAlertDialog,
    AdwDialog,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwWindow,
} from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkButton,
    GtkCallbackAction,
    GtkLabel,
    GtkPaned,
    GtkScrolledWindow,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
} from "@gtkx/jsx/gtk";
import { flushSync, InPortal, OutPortal, usePortalNode } from "@gtkx/react";
import { act, render, type RenderResult, screen, waitFor } from "@gtkx/testing";
import { Activity, createRef, type ReactNode, type RefObject, useImperativeHandle, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type DialogProps = { onClosed: () => void };
type DialogCase = { name: string; Dialog: (props: DialogProps) => ReactNode };

const CONTENT = "Nothing to report.";
const NOTICES = [{ id: "notice", value: CONTENT }];

const cases: DialogCase[] = [
    {
        name: "a dialog",
        Dialog: ({ onClosed }) => (
            <AdwDialog onClosed={onClosed}>
                <GtkLabel label={CONTENT} />
            </AdwDialog>
        ),
    },
    {
        name: "an alert dialog",
        Dialog: ({ onClosed }) => (
            <AdwAlertDialog heading="Report" onClosed={onClosed}>
                <GtkBox>
                    <GtkLabel label={CONTENT} />
                </GtkBox>
            </AdwAlertDialog>
        ),
    },
    {
        name: "a preferences dialog",
        Dialog: ({ onClosed }) => (
            <AdwPreferencesDialog onClosed={onClosed}>
                <AdwPreferencesPage>
                    <AdwPreferencesGroup>
                        <GtkLabel label={CONTENT} />
                    </AdwPreferencesGroup>
                </AdwPreferencesPage>
            </AdwPreferencesDialog>
        ),
    },
    {
        name: "a dialog with a list",
        Dialog: ({ onClosed }) => (
            <AdwDialog onClosed={onClosed} contentWidth={300} contentHeight={200}>
                <GtkScrolledWindow>
                    <ListView items={NOTICES} renderItem={({ item }) => <GtkLabel label={item} />} />
                </GtkScrolledWindow>
            </AdwDialog>
        ),
    },
];

const App = ({ children }: { children: (onClosed: () => void) => ReactNode }) => {
    const [isOpen, setOpen] = useState(true);

    return (
        <AdwWindow defaultWidth={600} defaultHeight={500}>
            {isOpen &&
                children(() => {
                    setOpen(false);
                })}
        </AdwWindow>
    );
};

const renderAnimated = (element: ReactNode) => render(element, { areAnimationsEnabled: true });

const findShownDialog = async (content: Gtk.Widget): Promise<Adw.Dialog> => {
    const dialog = content.getAncestor(Adw.Dialog);

    if (!(dialog instanceof Adw.Dialog)) {
        throw new Error("The content is not in a dialog");
    }

    await waitFor(() => {
        expect(dialog.getChild()?.getOpacity()).toBe(1);
        expect(content.getChildVisible() && content.getMapped()).toBe(true);
    });

    return dialog;
};

const isInDialogAtUnmap = (dialog: Adw.Dialog, content: Gtk.Widget): Promise<boolean> =>
    new Promise((resolve) => {
        dialog.once("unmap", () => {
            resolve(content.isAncestor(dialog));
        });
    });

const waitUntilClosed = (dialog: Adw.Dialog): Promise<void> =>
    waitFor(() => {
        expect(dialog).not.toBeRooted();
    });

describe("a dialog that fades out", () => {
    describe.each(cases)("$name", ({ Dialog }) => {
        it.each([
            {
                by: "the user closes it",
                close: (dialog: Adw.Dialog) =>
                    act(() => {
                        dialog.close();
                    }),
            },
            {
                by: "the app stops rendering it",
                close: (_dialog: Adw.Dialog, { rerender }: RenderResult) => rerender(<App>{() => null}</App>),
            },
        ])("keeps its content until it has left the window when $by", async ({ close }) => {
            const result = await renderAnimated(<App>{(onClosed) => <Dialog onClosed={onClosed} />}</App>);
            const content = await screen.findByText(CONTENT);
            const dialog = await findShownDialog(content);
            const isKept = isInDialogAtUnmap(dialog, content);

            const criticals = await collectCriticals(async () => {
                await close(dialog, result);
                await waitUntilClosed(dialog);
            });

            expect(await isKept).toBe(true);
            expect(content.isAncestor(dialog)).toBe(false);
            expect(criticals).toEqual([]);
        });
    });

    it("calls no handler of its content but those of the removal", async () => {
        const events: string[] = [];
        const button = createRef<Gtk.Button>();
        const shortcut = createRef<Gtk.Shortcut>();
        await renderAnimated(
            <App>
                {(onClosed) => (
                    <AdwDialog onClosed={onClosed}>
                        <GtkButton
                            ref={button}
                            label={CONTENT}
                            onClicked={() => events.push("clicked")}
                            onNotifyLabel={() => events.push("label")}
                            onUnmap={() => events.push("unmap")}
                            onUnrealize={() => events.push("unrealize")}
                            controllers={
                                <GtkShortcutController
                                    shortcuts={
                                        <GtkShortcut
                                            ref={shortcut}
                                            trigger={<GtkShortcutTrigger accelerator="F5" />}
                                            action={
                                                <GtkCallbackAction
                                                    callback={() => {
                                                        events.push("shortcut");

                                                        return true;
                                                    }}
                                                />
                                            }
                                        />
                                    }
                                />
                            }
                        />
                    </AdwDialog>
                )}
            </App>,
        );
        const content = button.current;
        const action = shortcut.current?.getAction();

        if (content === null) {
            throw new Error("The button is not mounted");
        }

        const dialog = await findShownDialog(content);
        await act(() => {
            flushSync(() => {
                dialog.close();
            });
            content.emit("clicked");
            content.setLabel("Closing");
            action?.activate(0, content, null);
            expect(dialog).toBeRooted();
            expect(events).toEqual([]);
        });

        await waitUntilClosed(dialog);
        expect(events).toEqual(["unmap", "unrealize"]);
    });

    it("gives a widget of the app to the element that takes it", async () => {
        const shared = new Gtk.Label({ label: CONTENT });
        const taker = createRef<Gtk.Paned>();
        const Host = ({ isOpen }: { isOpen: boolean }) => (
            <AdwWindow defaultWidth={600} defaultHeight={500}>
                {isOpen ? (
                    <AdwDialog>
                        <GtkPaned startChild={shared} />
                    </AdwDialog>
                ) : (
                    <GtkPaned ref={taker} startChild={shared} />
                )}
            </AdwWindow>
        );
        const { rerender } = await renderAnimated(<Host isOpen />);
        const dialog = await findShownDialog(shared);

        const criticals = await collectCriticals(async () => {
            await rerender(<Host isOpen={false} />);
            expect(shared.getParent()).toBe(taker.current);
            await waitUntilClosed(dialog);
        });

        expect(shared.getParent()).toBe(taker.current);
        expect(criticals).toEqual([]);
    });

    it("takes an element out at once when a portal keeps those around it mounted", async () => {
        const setNotes = createRef<(notes: string[]) => void>();
        const Host = () => {
            const node = usePortalNode();
            const [notes, set] = useState(["First", "Second", "Third"]);
            useImperativeHandle(setNotes, () => set);

            return (
                <AdwWindow defaultWidth={600} defaultHeight={500}>
                    {notes.includes("First") && (
                        <AdwDialog>
                            <OutPortal node={node} />
                        </AdwDialog>
                    )}
                    <InPortal node={node}>
                        <GtkBox>
                            {notes.map((note) => (
                                <GtkLabel key={note} label={note} />
                            ))}
                        </GtkBox>
                    </InPortal>
                </AdwWindow>
            );
        };
        await renderAnimated(<Host />);
        const first = await screen.findByText("First");
        const second = screen.getByText("Second");
        const dialog = await findShownDialog(first);

        await act(() => {
            flushSync(() => setNotes.current?.(["Second", "Third"]));
            expect(first.getParent()).toBeNull();

            flushSync(() => setNotes.current?.(["Third"]));
            expect(second.getParent()).toBeNull();
            expect(dialog).toBeRooted();
        });
    });

    it("takes its content out at once when an Activity boundary shows it again", async () => {
        const dialogRef: RefObject<Adw.Dialog | null> = createRef<Adw.Dialog>();
        const box = createRef<Gtk.Box>();
        const Host = ({ isVisible, notes }: { isVisible: boolean; notes: string[] }) => (
            <AdwWindow defaultWidth={600} defaultHeight={500}>
                <Activity mode={isVisible ? "visible" : "hidden"}>
                    <AdwDialog ref={dialogRef}>
                        <GtkBox ref={box}>
                            {notes.map((note) => (
                                <GtkLabel key={note} label={note} />
                            ))}
                        </GtkBox>
                    </AdwDialog>
                </Activity>
            </AdwWindow>
        );
        const { rerender } = await renderAnimated(<Host isVisible notes={[CONTENT, "Second"]} />);
        const label = await screen.findByText(CONTENT);
        await findShownDialog(label);
        await rerender(<Host isVisible={false} notes={[CONTENT, "Second"]} />);
        await rerender(<Host isVisible notes={[CONTENT, "Second"]} />);
        await rerender(<Host isVisible notes={["Second"]} />);

        expect(label.getParent()).toBeNull();
    });
});

it("calls no shortcut callback of an element React removed", async () => {
    const callback = vi.fn(() => true);
    const action = createRef<Gtk.CallbackAction>();
    const Shortcut = () => (
        <GtkShortcutController
            shortcuts={
                <GtkShortcut
                    trigger={<GtkShortcutTrigger accelerator="F5" />}
                    action={<GtkCallbackAction ref={action} callback={callback} />}
                />
            }
        />
    );
    const { rerender } = await render(<GtkLabel controllers={<Shortcut />}>Shortcut</GtkLabel>);
    const label = screen.getByText("Shortcut");
    const removed = action.current;
    expect(removed?.activate(0, label, null)).toBe(true);
    await rerender(<GtkLabel>Shortcut</GtkLabel>);

    expect(removed?.activate(0, label, null)).toBe(false);
    expect(callback).toHaveBeenCalledOnce();
});
