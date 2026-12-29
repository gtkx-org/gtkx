/// <reference types="@gtkx/react/env" />
import { type ToastController, ToastOverlay, ToastProvider, useToast } from "@gtkx/components";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwNavigationPage,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesWindow,
    AdwToastOverlay,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { render, renderHook, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useLayoutEffect } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const Probe = ({ onController }: { onController: (controller: ToastController) => void }): ReactNode => {
    const controller = useToast();

    useLayoutEffect(() => {
        onController(controller);
    });

    return <GtkLabel>probe</GtkLabel>;
};

const mounted = (overlayRef: RefObject<Adw.ToastOverlay | null>): Adw.ToastOverlay => {
    if (overlayRef.current === null) {
        throw new Error("Expected a mounted toast overlay");
    }

    return overlayRef.current;
};

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

const renderToastHost = async (): Promise<ToastController> => {
    const captured: { controller: ToastController | null } = { controller: null };

    await render(
        <ToastProvider>
            <ToastOverlay>
                <Probe
                    onController={(controller) => {
                        captured.controller = controller;
                    }}
                />
            </ToastOverlay>
        </ToastProvider>,
    );

    if (captured.controller === null) {
        throw new Error("probe did not capture the toast controller");
    }

    return captured.controller;
};

const renderWithoutOverlay = async (): Promise<ToastController> => {
    const { result } = await renderHook(useToast, {
        wrapper: ({ children }) => <ToastProvider>{children}</ToastProvider>,
    });

    return result.current;
};

const renderAfterOverlayUnmounts = async (): Promise<ToastController> => {
    const captured: { controller: ToastController | null } = { controller: null };

    const draw = (hasOverlay: boolean): ReactNode => (
        <ToastProvider>
            <Probe
                onController={(controller) => {
                    captured.controller = controller;
                }}
            />
            {hasOverlay && (
                <ToastOverlay>
                    <GtkLabel>content</GtkLabel>
                </ToastOverlay>
            )}
        </ToastProvider>
    );

    const { rerender } = await render(draw(true));
    await rerender(draw(false));

    if (captured.controller === null) {
        throw new Error("probe did not capture the toast controller");
    }

    return captured.controller;
};

const ShowButton = ({ label, title }: { label: string; title: string }): ReactNode => {
    const { show } = useToast();

    return (
        <GtkButton
            label={label}
            onClicked={() => {
                show({ title, buttonLabel: "Undo" });
            }}
        />
    );
};

const DismissButton = (): ReactNode => {
    const { dismissAll } = useToast();

    return <GtkButton label="Clear" onClicked={dismissAll} />;
};

const clickButton = (name: string) => userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name }));

const isToastIn = async (title: string, host: Gtk.Widget | null): Promise<boolean> => {
    const toast = await screen.findByText(title);

    return host !== null && toast.isAncestor(host);
};

const PreferencesContent = ({ children }: { children: ReactNode }): ReactNode => (
    <AdwPreferencesPage title="General">
        <AdwPreferencesGroup>{children}</AdwPreferencesGroup>
    </AdwPreferencesPage>
);

describe("render - toast", () => {
    it("shows a toast with the given options and returns it", async () => {
        const controller = await renderToastHost();

        const toast = controller.show({
            title: "Moved to Trash",
            buttonLabel: "Undo",
            timeout: 3,
            priority: Adw.ToastPriority.HIGH,
            useMarkup: true,
        });

        expect(toast).toHaveObjectProperty("title", "Moved to Trash");
        expect(toast).toHaveObjectProperty("buttonLabel", "Undo");
        expect(toast).toHaveObjectProperty("timeout", 3);
        expect(toast).toHaveObjectProperty("priority", Adw.ToastPriority.HIGH);
        expect(toast).toHaveObjectProperty("useMarkup", true);
        await screen.findByText("Moved to Trash");
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Undo" })).toBeEnabled();
    });

    it("invokes onButtonClicked when the toast button is activated", async () => {
        const controller = await renderToastHost();
        let clickCount = 0;

        const onButtonClicked = (): void => {
            clickCount += 1;
        };

        controller.show({ title: "Undoable", buttonLabel: "Undo", onButtonClicked });
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Undo" }));
        expect(clickCount).toBe(1);
    });

    it("dismisses a single toast and reports it through onDismissed", async () => {
        const controller = await renderToastHost();
        let dismissCount = 0;

        const onDismissed = (): void => {
            dismissCount += 1;
        };

        const toast = controller.show({ title: "Bye", onDismissed });
        toast.dismiss();

        await waitFor(() => {
            expect(dismissCount).toBe(1);
        });
    });

    it("dismisses every toast through dismissAll", async () => {
        const controller = await renderToastHost();
        let firstCount = 0;
        let secondCount = 0;

        const onFirst = (): void => {
            firstCount += 1;
        };

        const onSecond = (): void => {
            secondCount += 1;
        };

        controller.show({ title: "First", onDismissed: onFirst });
        controller.show({ title: "Second", onDismissed: onSecond });
        controller.dismissAll();

        await waitFor(() => {
            expect(firstCount).toBe(1);
            expect(secondCount).toBe(1);
        });
    });

    it("shows toasts from a component outside the overlay", async () => {
        const captured: { controller: ToastController | null } = { controller: null };

        await render(
            <ToastProvider>
                <Probe
                    onController={(controller) => {
                        captured.controller = controller;
                    }}
                />
                <ToastOverlay>
                    <GtkLabel>content</GtkLabel>
                </ToastOverlay>
            </ToastProvider>,
        );

        captured.controller?.show({ title: "From outside" });
        expect(await screen.findByText("From outside")).toBeVisible();
    });

    it("shows a toast requested by the mount effect of the component rendering the overlay", async () => {
        const Host = (): ReactNode => {
            const toast = useToast();

            useLayoutEffect(() => {
                toast.show({ title: "Shown on mount" });
            }, [toast]);

            return (
                <ToastOverlay>
                    <GtkLabel>content</GtkLabel>
                </ToastOverlay>
            );
        };

        await render(
            <ToastProvider>
                <Host />
            </ToastProvider>,
        );

        expect(await screen.findByText("Shown on mount")).toBeVisible();
    });

    it("targets the overlay mounted last and falls back when it unmounts", async () => {
        const first = createRef<Adw.ToastOverlay>();
        const second = createRef<Adw.ToastOverlay>();
        const captured: { controller: ToastController | null } = { controller: null };

        const draw = (hasSecond: boolean): ReactNode => (
            <ToastProvider>
                <Probe
                    onController={(controller) => {
                        captured.controller = controller;
                    }}
                />
                <ToastOverlay ref={first}>
                    <GtkLabel>first</GtkLabel>
                </ToastOverlay>
                {hasSecond && (
                    <ToastOverlay ref={second}>
                        <GtkLabel>second</GtkLabel>
                    </ToastOverlay>
                )}
            </ToastProvider>
        );

        const { rerender } = await render(draw(true));
        captured.controller?.show({ title: "On second" });
        expect(await within(mounted(second)).findByText("On second")).toBeVisible();
        await rerender(draw(false));
        captured.controller?.show({ title: "On first" });
        expect(await within(mounted(first)).findByText("On first")).toBeVisible();
    });

    it("keeps targeting the overlay mounted last when an earlier one gets a new ref", async () => {
        const second = createRef<Adw.ToastOverlay>();
        const captured: { controller: ToastController | null } = { controller: null };

        const draw = (firstRef: (overlay: Adw.ToastOverlay | null) => void): ReactNode => (
            <ToastProvider>
                <Probe
                    onController={(controller) => {
                        captured.controller = controller;
                    }}
                />
                <ToastOverlay ref={firstRef}>
                    <GtkLabel>first</GtkLabel>
                </ToastOverlay>
                <ToastOverlay ref={second}>
                    <GtkLabel>second</GtkLabel>
                </ToastOverlay>
            </ToastProvider>
        );

        const { rerender } = await render(draw(() => undefined));
        await rerender(draw(() => undefined));
        captured.controller?.show({ title: "Still on second" });
        expect(await within(mounted(second)).findByText("Still on second")).toBeVisible();
    });

    it("still shows toasts on the overlay a deprecated overlayRef names", async () => {
        const overlayRef = createRef<Adw.ToastOverlay>();
        const captured: { controller: ToastController | null } = { controller: null };

        await render(
            <ToastProvider overlayRef={overlayRef}>
                <AdwToastOverlay ref={overlayRef}>
                    <Probe
                        onController={(controller) => {
                            captured.controller = controller;
                        }}
                    />
                </AdwToastOverlay>
            </ToastProvider>,
        );

        captured.controller?.show({ title: "Through the ref" });
        expect(await screen.findByText("Through the ref")).toBeVisible();
    });

    it("throws when ToastOverlay is rendered outside a ToastProvider", async () => {
        await expect(render(<ToastOverlay />)).rejects.toThrow();
    });

    it("throws when useToast is used outside a ToastProvider", async () => {
        await expect(renderHook(useToast)).rejects.toThrow();
    });
});

describe("render - toast after the provider unmounts", () => {
    it("returns an unattached toast without a warning", async () => {
        const captured: { controller: ToastController | null } = { controller: null };

        const { unmount } = await render(
            <ToastProvider>
                <Probe
                    onController={(controller) => {
                        captured.controller = controller;
                    }}
                />
                <ToastOverlay>
                    <GtkLabel>content</GtkLabel>
                </ToastOverlay>
            </ToastProvider>,
        );

        await unmount();
        const stderr = observeStderr();
        expect(captured.controller?.show({ title: "Too late" })).toHaveObjectProperty("title", "Too late");
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe.skipIf(future.v3ToastShowErrors)("render - toast without a mounted overlay", () => {
    it("returns an unattached toast, warns, and permits dismissal", async () => {
        const stderr = observeStderr();
        const controller = await renderWithoutOverlay();
        const toast = controller.show({ title: "Unattached" });
        expect(toast).toHaveObjectProperty("title", "Unattached");
        expect(screen.queryByText("Unattached")).toBeNull();
        expect(stderr).toHaveBeenCalled();
        controller.dismissAll();
    });
});

describe.runIf(future.v3ToastShowErrors)("render - toast without a mounted overlay (v3ToastShowErrors)", () => {
    it("throws before the overlay mounts", async () => {
        const controller = await renderWithoutOverlay();
        expect(() => controller.show({ title: "Unattached" })).toThrow();
    });

    it("throws after the overlay unmounts", async () => {
        const controller = await renderAfterOverlayUnmounts();
        expect(() => controller.show({ title: "Unattached" })).toThrow();
    });
});

describe("toasts in a preferences dialog", () => {
    const renderPreferences = async (children: ReactNode, beside: ReactNode = null) => {
        const dialog = createRef<Adw.PreferencesDialog>();
        const overlay = createRef<Adw.ToastOverlay>();

        const element = (isOpen: boolean): ReactNode => (
            <ToastProvider>
                <AdwWindow defaultWidth={600} defaultHeight={500}>
                    <ToastOverlay ref={overlay}>
                        <GtkBox>{beside}</GtkBox>
                    </ToastOverlay>
                    {isOpen && (
                        <AdwPreferencesDialog ref={dialog} onClosed={() => {}}>
                            {children}
                        </AdwPreferencesDialog>
                    )}
                </AdwWindow>
            </ToastProvider>
        );

        const { rerender } = await render(element(true), { container: rootElement });

        return { dialog: dialog.current, overlay, close: () => rerender(element(false)) };
    };

    it("shows and dismisses those raised inside the dialog in the dialog", async () => {
        const { dialog } = await renderPreferences(
            <PreferencesContent>
                <ShowButton label="Rename" title="Renamed" />
                <DismissButton />
            </PreferencesContent>,
        );

        await clickButton("Rename");
        expect(await isToastIn("Renamed", dialog)).toBe(true);
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Undo" }));
        await clickButton("Rename");
        await clickButton("Clear");

        await waitFor(() => {
            expect(screen.queryByText("Renamed")).toBeNull();
        });
    });

    it("shows those raised in each of its subpages in the dialog", async () => {
        const { dialog } = await renderPreferences(
            <>
                <AdwNavigationPage title="First">
                    <ShowButton label="Show first" title="From the first" />
                </AdwNavigationPage>
                <AdwNavigationPage title="Second">
                    <ShowButton label="Show second" title="From the second" />
                </AdwNavigationPage>
            </>,
        );

        await clickButton("Show second");
        expect(await isToastIn("From the second", dialog)).toBe(true);
        dialog?.popSubpage();
        await clickButton("Show first");
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Undo" }));
        expect(await isToastIn("From the first", dialog)).toBe(true);
    });

    it("shows those raised elsewhere, while the dialog is open, in the window", async () => {
        const captured: { controller: ToastController | null } = { controller: null };

        const { dialog, overlay } = await renderPreferences(
            <PreferencesContent>
                <GtkLabel>row</GtkLabel>
            </PreferencesContent>,
            <Probe
                onController={(controller) => {
                    captured.controller = controller;
                }}
            />,
        );

        captured.controller?.show({ title: "From the window" });
        expect(await isToastIn("From the window", dialog)).toBe(false);
        expect(await isToastIn("From the window", overlay.current)).toBe(true);
    });

    it("shows those raised by content portaled out of the dialog in the dialog", async () => {
        const captured: { controller: ToastController | null } = { controller: null };

        const { dialog } = await renderPreferences(
            <PreferencesContent>
                {createPortal(
                    <Probe
                        onController={(controller) => {
                            captured.controller = controller;
                        }}
                    />,
                    new Gtk.Box(),
                )}
            </PreferencesContent>,
        );

        captured.controller?.show({ title: "From a portal" });
        expect(await isToastIn("From a portal", dialog)).toBe(true);
    });

    it("prefers a ToastOverlay or a ToastProvider rendered in the dialog", async () => {
        const nested = createRef<Adw.ToastOverlay>();
        const own = createRef<Adw.ToastOverlay>();

        await renderPreferences(
            <PreferencesContent>
                <ToastOverlay ref={nested}>
                    <ShowButton label="Tag" title="Tagged" />
                </ToastOverlay>
                <ToastProvider>
                    <ToastOverlay ref={own}>
                        <ShowButton label="Move" title="Moved" />
                    </ToastOverlay>
                </ToastProvider>
            </PreferencesContent>,
        );

        await clickButton("Move");
        expect(await isToastIn("Moved", own.current)).toBe(true);
        await clickButton("Tag");
        expect(await isToastIn("Tagged", nested.current)).toBe(true);
    });

    it("shows those raised once the dialog has closed in the window", async () => {
        const captured: { controller: ToastController | null } = { controller: null };

        const { overlay, close } = await renderPreferences(
            <PreferencesContent>
                <Probe
                    onController={(controller) => {
                        captured.controller = controller;
                    }}
                />
            </PreferencesContent>,
        );

        await close();
        captured.controller?.show({ title: "Finished" });
        expect(await isToastIn("Finished", overlay.current)).toBe(true);
    });

    it("needs no ToastProvider", async () => {
        const dialog = createRef<Adw.PreferencesDialog>();

        await render(
            <AdwWindow defaultWidth={600} defaultHeight={500}>
                <AdwPreferencesDialog ref={dialog} onClosed={() => {}}>
                    <PreferencesContent>
                        <ShowButton label="Rename" title="Renamed" />
                    </PreferencesContent>
                </AdwPreferencesDialog>
            </AdwWindow>,
            { container: rootElement },
        );

        await clickButton("Rename");
        expect(await isToastIn("Renamed", dialog.current)).toBe(true);
    });

    it("works in a preferences window too", async () => {
        const window = createRef<Adw.PreferencesWindow>();

        await render(
            <AdwPreferencesWindow ref={window} defaultWidth={600} defaultHeight={500}>
                <PreferencesContent>
                    <ShowButton label="Rename" title="Renamed" />
                </PreferencesContent>
            </AdwPreferencesWindow>,
            { container: rootElement },
        );

        await clickButton("Rename");
        expect(await isToastIn("Renamed", window.current)).toBe(true);
    });
});
