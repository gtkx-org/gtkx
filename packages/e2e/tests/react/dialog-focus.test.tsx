import type * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwDialog,
    AdwNavigationPage,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkEntry, GtkWindow } from "@gtkx/jsx/gtk";
import { InPortal, OutPortal, rootElement, usePortalNode } from "@gtkx/react";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { Activity, createRef, type ReactNode, StrictMode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { findShownDialog } from "../helpers/shown-dialog.js";

type HostProps = { children: ReactNode };

const EffectFields = () => {
    const entry = useRef<Gtk.Entry>(null);

    useEffect(() => {
        entry.current?.grabFocus();
    }, []);

    return (
        <GtkBox>
            <GtkButton label="Cancel" />
            <GtkEntry ref={entry} placeholderText="Name" />
        </GtkBox>
    );
};

const LayoutEffectFields = () => {
    const entry = useRef<Gtk.Entry>(null);

    useLayoutEffect(() => {
        entry.current?.grabFocus();
    }, []);

    return (
        <GtkBox>
            <GtkButton label="Cancel" />
            <GtkEntry ref={entry} placeholderText="Name" />
        </GtkBox>
    );
};

const RefFields = () => (
    <GtkBox>
        <GtkButton label="Cancel" />
        <GtkEntry ref={(entry) => void entry?.grabFocus()} placeholderText="Name" />
    </GtkBox>
);

const AdwaitaHost = ({ children }: HostProps) => (
    <AdwWindow defaultWidth={800} defaultHeight={600}>
        {children}
    </AdwWindow>
);

const PlainHost = ({ children }: HostProps) => (
    <GtkWindow defaultWidth={800} defaultHeight={600}>
        {children}
    </GtkWindow>
);

const MovedHost = ({ children }: HostProps) => {
    const node = usePortalNode();

    return (
        <>
            <InPortal node={node}>
                <GtkBox>{children}</GtkBox>
            </InPortal>
            <AdwWindow defaultWidth={800} defaultHeight={600}>
                <OutPortal node={node} />
            </AdwWindow>
        </>
    );
};

const hosts = [
    { place: "over its window", Host: AdwaitaHost },
    { place: "in a window of its own", Host: PlainHost },
    { place: "over the window of an OutPortal", Host: MovedHost },
];

const ways = [
    { way: "an effect", Fields: EffectFields },
    { way: "a layout effect", Fields: LayoutEffectFields },
    { way: "a ref callback", Fields: RefFields },
];

const cases = hosts.flatMap((host) => ways.map((way) => ({ ...host, ...way })));

const expectFocusedName = async (): Promise<void> => {
    const entry = await screen.findByPlaceholderText("Name");
    await findShownDialog(entry);
    expect(entry.getFirstChild()).toHaveFocus();
    await userEvent.keyboard("Typed");
    expect(entry).toHaveDisplayValue("Typed");
};

describe.each(cases)("the focus that $way sets in a dialog $place", ({ Host, Fields }) => {
    it("stays when the dialog opens", async () => {
        const App = () => {
            const [isOpen, setOpen] = useState(false);

            return (
                <Host>
                    <GtkButton label="Open" onClicked={() => setOpen(true)} />
                    {isOpen && (
                        <AdwDialog>
                            <Fields />
                        </AdwDialog>
                    )}
                </Host>
            );
        };

        await render(<App />, { container: rootElement });
        await userEvent.click(await screen.findByText("Open"));
        await expectFocusedName();
    });

    it("stays when the dialog mounts with its window", async () => {
        await render(
            <Host>
                <GtkButton label="Under" />
                <AdwDialog>
                    <Fields />
                </AdwDialog>
            </Host>,
            { container: rootElement },
        );

        await expectFocusedName();
    });

    it("stays in Strict Mode", async () => {
        await render(
            <StrictMode>
                <Host>
                    <AdwDialog>
                        <Fields />
                    </AdwDialog>
                </Host>
            </StrictMode>,
            { container: rootElement },
        );

        await expectFocusedName();
    });
});

describe.each(hosts)("the focus that the component of a dialog $place sets", ({ Host }) => {
    const Naming = () => {
        const entry = useRef<Gtk.Entry>(null);

        useEffect(() => {
            entry.current?.grabFocus();
        }, []);

        return (
            <AdwDialog>
                <GtkBox>
                    <GtkButton label="Cancel" />
                    <GtkEntry ref={entry} placeholderText="Name" />
                </GtkBox>
            </AdwDialog>
        );
    };

    it("stays when the dialog opens", async () => {
        const App = () => {
            const [isOpen, setOpen] = useState(false);

            return (
                <Host>
                    <GtkButton label="Open" onClicked={() => setOpen(true)} />
                    {isOpen && <Naming />}
                </Host>
            );
        };

        await render(<App />, { container: rootElement });
        await userEvent.click(await screen.findByText("Open"));
        await expectFocusedName();
    });

    it("stays when the dialog mounts with its window", async () => {
        await render(
            <Host>
                <Naming />
            </Host>,
            { container: rootElement },
        );

        await expectFocusedName();
    });
});

describe.each(ways)("the focus that $way sets in a subpage", ({ Fields }) => {
    it.each([{ isOpenAtOnce: true }, { isOpenAtOnce: false }])(
        "stays when the subpage opens (with its dialog: $isOpenAtOnce)",
        async ({ isOpenAtOnce }) => {
            const App = () => {
                const [isOpen, setOpen] = useState(isOpenAtOnce);

                return (
                    <AdwaitaHost>
                        <AdwPreferencesDialog>
                            <AdwPreferencesPage>
                                <AdwPreferencesGroup>
                                    <GtkButton label="Open" onClicked={() => setOpen(true)} />
                                </AdwPreferencesGroup>
                            </AdwPreferencesPage>
                            {isOpen && (
                                <AdwNavigationPage title="Subpage">
                                    <Fields />
                                </AdwNavigationPage>
                            )}
                        </AdwPreferencesDialog>
                    </AdwaitaHost>
                );
            };

            await render(<App />, { container: rootElement });

            if (!isOpenAtOnce) {
                await userEvent.click(await screen.findByText("Open"));
            }

            await expectFocusedName();
        },
    );
});

describe.each(hosts)("the focusWidget of a dialog $place", ({ Host }) => {
    const Named = () => {
        const [entry, setEntry] = useState<Gtk.Entry | null>(null);

        return (
            <AdwDialog focusWidget={entry}>
                <GtkBox>
                    <GtkButton label="Cancel" />
                    <GtkEntry ref={setEntry} placeholderText="Name" />
                </GtkBox>
            </AdwDialog>
        );
    };

    const app = (
        <Host>
            <Named />
        </Host>
    );

    it("has the focus in a dialog that mounts with its window", async () => {
        await render(app, { container: rootElement });
        await expectFocusedName();
    });

    it("has the focus in Strict Mode", async () => {
        await render(<StrictMode>{app}</StrictMode>, { container: rootElement });
        await expectFocusedName();
    });
});

describe("a dialog inside another dialog", () => {
    const Nested = ({ isShown = true }: { isShown?: boolean }) => (
        <Activity mode={isShown ? "visible" : "hidden"}>
            <AdwDialog title="Outer">
                <GtkBox>
                    <GtkButton label="Outer" />
                    <AdwDialog title="Inner">
                        <EffectFields />
                    </AdwDialog>
                </GtkBox>
            </AdwDialog>
        </Activity>
    );

    const expectInnerOnTop = async (window: Adw.Window | null): Promise<void> => {
        await findShownDialog(await screen.findByPlaceholderText("Name"));
        expect(window?.getVisibleDialog()).toHaveObjectProperty("title", "Inner");
    };

    it("opens over it when both mount with their window", async () => {
        const window = createRef<Adw.Window>();

        const criticals = await collectCriticals(async () => {
            await render(
                <AdwWindow ref={window} defaultWidth={800} defaultHeight={600}>
                    <Nested />
                </AdwWindow>,
                { container: rootElement },
            );

            await expectInnerOnTop(window.current);
        });

        expect(criticals).toEqual([]);
    });

    it("opens over it when both mount in an open window, and when an Activity shows them again", async () => {
        const window = createRef<Adw.Window>();

        const ui = (isOpen: boolean, isShown: boolean) => (
            <AdwWindow ref={window} defaultWidth={800} defaultHeight={600}>
                {isOpen && <Nested isShown={isShown} />}
            </AdwWindow>
        );

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(ui(false, true), { container: rootElement });
            await rerender(ui(true, true));
            await expectInnerOnTop(window.current);
            await rerender(ui(true, false));

            await waitFor(() => {
                expect(window.current?.getDialogs().getNItems()).toBe(0);
            });

            await rerender(ui(true, true));
            await expectInnerOnTop(window.current);
        });

        expect(criticals).toEqual([]);
    });
});

describe.runIf(future.v3UseGlitter)("the focus in a dialog on Glitter", () => {
    it("stays in the upper of two dialogs that mount with their window", async () => {
        await render(
            <AdwWindow defaultWidth={800} defaultHeight={600}>
                <AdwDialog title="Lower">
                    <GtkButton label="Lower" />
                </AdwDialog>
                <AdwDialog title="Upper">
                    <EffectFields />
                </AdwDialog>
            </AdwWindow>,
            { container: rootElement },
        );

        await expectFocusedName();
    });

    it("lets Escape close the dialog after its focused button is disabled", async () => {
        const onClosed = vi.fn();

        const Saving = () => {
            const [isSaving, setSaving] = useState(false);

            return (
                <AdwWindow defaultWidth={800} defaultHeight={600}>
                    <AdwDialog onClosed={onClosed}>
                        <GtkButton label="Save" sensitive={!isSaving} onClicked={() => setSaving(true)} />
                    </AdwDialog>
                </AdwWindow>
            );
        };

        await render(<Saving />, { container: rootElement });
        const save = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" });
        await findShownDialog(save);
        save.grabFocus();
        await userEvent.click(save);
        expect(save).toBeDisabled();
        await userEvent.keyboard("{Escape}");

        await waitFor(() => {
            expect(onClosed).toHaveBeenCalledOnce();
        });
    });
});
