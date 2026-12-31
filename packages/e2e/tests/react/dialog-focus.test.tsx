import type * as Gtk from "@gtkx/gi/gtk";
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
import { render, screen, userEvent } from "@gtkx/testing";
import { type ReactNode, StrictMode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { describe, expect, it } from "vitest";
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
    it("has the focus in a dialog that mounts with its window", async () => {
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

        await render(
            <Host>
                <Named />
            </Host>,
            { container: rootElement },
        );

        await expectFocusedName();
    });
});
