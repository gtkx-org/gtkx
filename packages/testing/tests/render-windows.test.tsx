import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwDialog } from "@gtkx/jsx/adw";
import {
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkEntry,
    GtkLabel,
    GtkMenuButton,
    GtkPopover,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { createRoot, rootElement } from "@gtkx/react";
import { onExit } from "@gtkx/runtime";
import { act, cleanup, configure, getConfig, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { use, useEffect, useRef, useState } from "react";
import { describe, expect, it } from "vitest";

const LOAD_MS = 300;
const TEST_TIMEOUT = 10_000;
const LONGER_THAN_A_TEST_MS = 3_600_000;

const resolveLater = <T,>(value: T): Promise<T> =>
    new Promise((resolve) => {
        setTimeout(resolve, LOAD_MS, value);
    });

const Loaded = ({ load }: { load: Promise<string> }): ReactNode => <GtkLabel>{use(load)}</GtkLabel>;

const loadingApplication = (load: Promise<string>): ReactNode => (
    <GtkApplication applicationId="org.gtkx.loadingapplication">
        <GtkApplicationWindow title="Boards">
            <Loaded load={load} />
        </GtkApplicationWindow>
    </GtkApplication>
);

const LateWindow = (): ReactNode => {
    const [isLoaded, setIsLoaded] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => {
            setIsLoaded(true);
        }, LOAD_MS);

        return () => {
            clearTimeout(timer);
        };
    }, []);

    return isLoaded && <GtkApplicationWindow title="Notes" />;
};

const SplashThenMain = ({ onSplash }: { onSplash: (window: Gtk.Window) => void }): ReactNode => {
    const [splash, setSplash] = useState<Gtk.Window | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        const parent = splash?.getTransientFor();

        if (!splash || !parent) {
            return;
        }

        const finishLoading = (): void => {
            setIsLoading(false);
        };

        onSplash(splash);

        if (parent.getMapped()) {
            finishLoading();
        } else {
            parent.on("map", finishLoading);
        }
    }, [splash, onSplash]);

    return isLoading ? (
        <GtkWindow key="splash" title="Splash" ref={setSplash} />
    ) : (
        <GtkWindow key="main" title="Main" />
    );
};

const OpenMenu = (): ReactNode => {
    const button = useRef<Gtk.MenuButton | null>(null);

    useEffect(() => {
        button.current?.popup();
    }, []);

    return (
        <GtkMenuButton
            ref={button}
            label="Tag"
            popover={
                <GtkPopover autohide={false}>
                    <GtkLabel label="Pick a tag" />
                </GtkPopover>
            }
        />
    );
};

it("opens a menu that an effect opens as the tree mounts", async () => {
    await render(<OpenMenu />);
    expect(screen.getByText("Pick a tag")).toBeVisible();
});

describe("windows a tree opens over the harness window", () => {
    it("keeps a popover open that starts open in a dialog", async () => {
        const closed: string[] = [];

        await render(
            <AdwDialog contentWidth={400} contentHeight={300}>
                <GtkBox>
                    <GtkButton label="Tag" />
                    <GtkPopover
                        defaultVisible
                        autohide={false}
                        onClosed={() => {
                            closed.push("closed");
                        }}
                    >
                        <GtkLabel label="Pick a tag" />
                    </GtkPopover>
                </GtkBox>
            </AdwDialog>,
        );

        expect(screen.getByText("Pick a tag")).toBeVisible();
        expect(closed).toEqual([]);
    });

    it("shows a window once", async () => {
        const events: string[] = [];

        await render(
            <GtkWindow
                title="Tools"
                onShow={() => {
                    events.push("show");
                }}
                onHide={() => {
                    events.push("hide");
                }}
            />,
        );

        expect(events).toEqual(["show"]);
    });

    it("leaves a window closed that the app closed while rendering", async () => {
        const splashes: Gtk.Window[] = [];

        await render(
            <SplashThenMain
                onSplash={(window) => {
                    splashes.push(window);
                }}
            />,
        );

        const main = await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Main", as: Gtk.Window });

        await waitFor(() => {
            expect(main.isActive()).toBe(true);
        });

        expect(splashes.map((splash) => splash.getMapped())).toEqual([false]);
    });

    it("focuses the text a window starts with, unselected and with the caret at the end", async () => {
        await render(
            <GtkWindow title="Rename">
                <GtkEntry text="draft" />
            </GtkWindow>,
        );

        const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.Entry });
        expect(entry.getSelectionBounds()[0]).toBe(false);
        expect(entry.getPosition()).toBe("draft".length);
    });
});

describe("render of an app whose window waits", () => {
    it("waits for the window of an app that suspends on its data", async () => {
        const { container } = await render(loadingApplication(resolveLater("Product")), { container: rootElement });
        expect(container).toBe(screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Boards" }));
        expect(screen.getByText("Product")).toBeVisible();
    });

    it(
        "rejects as soon as the app ends without one",
        async () => {
            const { windowActivationTimeout } = getConfig();
            configure({ windowActivationTimeout: LONGER_THAN_A_TEST_MS });
            const ends: string[] = [];

            try {
                await expect(
                    render(
                        <GtkApplication
                            applicationId="org.gtkx.endedapplication"
                            onShutdown={() => {
                                ends.push("shutdown");
                            }}
                        >
                            <LateWindow />
                        </GtkApplication>,
                        { container: rootElement },
                    ),
                ).rejects.toThrow();
            } finally {
                configure({ windowActivationTimeout });
            }

            expect(ends).toEqual(["shutdown"]);
        },
        TEST_TIMEOUT,
    );
});

describe("screen in a test that starts the app without render", () => {
    it("finds the window that the app opens, and nothing after cleanup", async () => {
        let ring = (): void => undefined;

        const Alarm = (): ReactNode => {
            const [isRinging, setIsRinging] = useState(false);

            useEffect(() => {
                ring = () => {
                    setIsRinging(true);
                };
            }, []);

            return (
                isRinging && (
                    <GtkApplicationWindow title="Alarm">
                        <GtkLabel label="Wake up" />
                    </GtkApplicationWindow>
                )
            );
        };

        const root = createRoot();

        try {
            await act(() => {
                root.render(
                    <GtkApplication applicationId="org.gtkx.clock" startupChildren={<Alarm />}>
                        <GtkApplicationWindow title="Clock" />
                    </GtkApplication>,
                );
            });

            await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Clock" });
            expect(screen.queryByText("Wake up")).toBeNull();

            await act(() => {
                ring();
            });

            expect(await screen.findByText("Wake up")).toBeVisible();
        } finally {
            await act(() => {
                root.unmount();
            });
        }

        await waitFor(() => {
            expect(screen.queryAllByRole(Gtk.AccessibleRole.WINDOW)).toEqual([]);
        });
    });

    it("searches the open windows again once cleanup has ended a render", async () => {
        await render(<GtkLabel label="Rendered" />, { baseElement: new Gtk.Box() });
        expect(screen.queryByText("Rendered")).toBeNull();
        await cleanup();
        const window = new Gtk.Window({ title: "Own", child: new Gtk.Label({ label: "Presented" }) });

        try {
            window.present();
            expect(await screen.findByText("Presented")).toBeVisible();
        } finally {
            window.destroy();
        }
    });
});

describe("cleanup of the windows left open", () => {
    const ImportWindow = (): ReactNode => {
        const [window, setWindow] = useState<Gtk.Window | null>(null);

        return (
            <GtkWindow ref={setWindow}>
                <GtkButton
                    label="Import"
                    onClicked={() => {
                        void new Gtk.FileDialog({ title: "Import" }).open(window).catch(() => undefined);
                    }}
                />
            </GtkWindow>
        );
    };

    const queryChooser = (): Gtk.Accessible | null => screen.queryByRole(Gtk.AccessibleRole.DIALOG, { name: "Import" });

    it("closes a file chooser, so that the next render can be clicked", async () => {
        await render(<ImportWindow />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Import" }));
        await screen.findByRole(Gtk.AccessibleRole.DIALOG, { name: "Import" });
        await cleanup();
        await render(<ImportWindow />);
        expect(queryChooser()).toBeNull();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Import" }));
        expect(await screen.findByRole(Gtk.AccessibleRole.DIALOG, { name: "Import" })).toBeVisible();
    });
});

describe("teardown of a file", () => {
    it("unmounts the roots left mounted before it releases native objects", async () => {
        const mounted = new Set<string>();

        const Left = ({ name }: { name: string }): ReactNode => {
            useEffect(() => {
                mounted.add(name);

                return () => {
                    mounted.delete(name);
                };
            }, [name]);

            return <GtkLabel>{name}</GtkLabel>;
        };

        await act(() => {
            createRoot(new Gtk.Box()).render(<Left name="box" />);

            createRoot().render(
                <GtkApplication applicationId="org.gtkx.leftapplication">
                    <GtkApplicationWindow>
                        <Left name="application" />
                    </GtkApplicationWindow>
                </GtkApplication>,
            );
        });

        await waitFor(() => {
            expect(mounted).toEqual(new Set(["box", "application"]));
        });

        onExit(() => {
            expect(mounted).toEqual(new Set());
        });
    });
});
