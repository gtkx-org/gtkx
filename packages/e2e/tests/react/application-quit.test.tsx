import type { Root } from "@gtkx/react";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { createRoot, rootElement, useApplication } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, userEvent } from "@gtkx/testing";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRef, useEffect, useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppIdFactory } from "../helpers/unique-name.js";

type QuittingApplication = {
    application: Adw.Application;
    window: Adw.ApplicationWindow;
    root: Root;
};

type QuittingOptions = {
    throwing?: string | undefined;
    onShutdown?: ((root: Root) => void) | undefined;
    onUncaughtError?: ((error: unknown) => void) | undefined;
};

type QuitPath = {
    name: string;
    quit: (app: QuittingApplication) => unknown;
};

type RootUnmount = {
    when: string;
    onShutdown?: (root: Root) => void;
    beforeQuit?: (root: Root) => void;
    afterQuit?: (root: Root) => void;
    events: string[];
};

type LoggedProps = {
    events: string[];
    name: string;
    failure?: Error | undefined;
    children?: ReactNode;
};

const uniqueAppId = createAppIdFactory("org.gtkx.applicationquittest");
const mounted: Root[] = [];
const ALL_CLEANUPS = ["content cleanup", "root cleanup", "other root cleanup"];

const QUIT_PATHS: QuitPath[] = [
    { name: "the application quits", quit: ({ application }) => application.quit() },
    { name: "its last window closes", quit: ({ window }) => window.close() },
    { name: "its quit action is activated", quit: ({ application }) => application.activateAction("quit", null) },
    {
        name: "its quit accelerator is pressed",
        quit: ({ window }) => userEvent.keyboard(window, "{Control>}q{/Control}"),
    },
    {
        name: "its last hold is released",
        quit: ({ application, window }) => {
            application.hold();
            window.close();
            application.release();
        },
    },
];

const ROOT_UNMOUNTS: RootUnmount[] = [
    {
        when: "before the application quits",
        beforeQuit: (root) => root.unmount(),
        events: ["root cleanup", "content cleanup"],
    },
    {
        when: "from its shutdown handler",
        onShutdown: (root) => root.unmount(),
        events: ["root cleanup", "content cleanup", "other root cleanup"],
    },
    { when: "after the application quits", afterQuit: (root) => root.unmount(), events: ALL_CLEANUPS },
];

const quitAction = <GSimpleAction name="quit" onActivate={() => Gio.Application.getDefault()?.quit()} />;
const quitAccels = [{ detailedActionName: "app.quit", accels: ["<Control>q"] }];

const Logged = ({ events, name, failure, children }: LoggedProps): ReactNode => {
    useEffect(() => {
        events.push(`${name} effect`);

        return () => {
            events.push(`${name} cleanup`);

            if (failure !== undefined) {
                throw failure;
            }
        };
    }, [events, name, failure]);

    return children;
};

const Cleanup = ({ onCleanup, children }: { onCleanup: () => void; children?: ReactNode }): ReactNode => {
    useEffect(() => onCleanup, [onCleanup]);

    return children;
};

const WindowCount = ({ counts }: { counts: number[] }): ReactNode => {
    const application = useApplication();
    useLayoutEffect(() => () => void counts.push(application.getWindows().length), [application, counts]);

    return null;
};

const createMountedRoot = (onUncaughtError?: (error: unknown) => void): Root => {
    const root = createRoot({ ...rootElement }, { onUncaughtError });
    mounted.push(root);

    return root;
};

const renderQuittingApplication = async (
    events: string[],
    { throwing, onShutdown, onUncaughtError }: QuittingOptions = {},
): Promise<QuittingApplication> => {
    const appRef = createRef<Adw.Application>();
    const windowRef = createRef<Adw.ApplicationWindow>();
    const root = createMountedRoot(onUncaughtError);

    const failureFor = (name: string): Error | undefined =>
        throwing === name ? new Error("Cleanup failed") : undefined;

    await act(() => {
        root.render(
            <Logged events={events} name="root" failure={failureFor("root")}>
                <AdwApplication
                    ref={appRef}
                    applicationId={uniqueAppId()}
                    flags={Gio.ApplicationFlags.NON_UNIQUE}
                    actions={quitAction}
                    actionAccels={quitAccels}
                    onShutdown={() => onShutdown?.(root)}
                >
                    <AdwApplicationWindow ref={windowRef}>
                        <Logged events={events} name="content" failure={failureFor("content")} />
                    </AdwApplicationWindow>
                </AdwApplication>
            </Logged>,
        );

        createMountedRoot().render(<Logged events={events} name="other root" />);
    });

    if (appRef.current === null || windowRef.current === null) {
        throw new Error("The application did not render its window");
    }

    events.length = 0;

    return { application: appRef.current, window: windowRef.current, root };
};

const requireApplication = (application: Adw.Application | null): Adw.Application => {
    if (application === null) {
        throw new Error("The application did not render");
    }

    return application;
};

const quitAndWait = async (application: Gio.Application): Promise<void> => {
    await act(() => application.quit());
    await vi.waitFor(() => expect(Gio.Application.getDefault()).toBeNull());
};

afterEach(async () => {
    const roots = [...mounted];
    mounted.length = 0;

    for (const root of roots) {
        await act(() => {
            root.unmount();
        });
    }
});

describe("render - Application quit", () => {
    it.each(QUIT_PATHS)("unmounts every root when $name", async ({ quit }) => {
        const events: string[] = [];
        const app = await renderQuittingApplication(events);
        await act(() => quit(app));
        await vi.waitFor(() => expect(Gio.Application.getDefault()).toBeNull());
        expect(events).toEqual(ALL_CLEANUPS);
    });

    it("unmounts every root when the application ends while it handles its command line", async () => {
        const events: string[] = [];
        const previousExitCode = process.exitCode;

        try {
            await act(() => {
                createMountedRoot().render(
                    <Logged events={events} name="root">
                        <AdwApplication
                            applicationId={uniqueAppId()}
                            flags={Gio.ApplicationFlags.NON_UNIQUE}
                            onHandleLocalOptions={() => 0}
                        >
                            <AdwApplicationWindow />
                        </AdwApplication>
                    </Logged>,
                );

                createMountedRoot().render(<Logged events={events} name="other root" />);
            });
        } finally {
            process.exitCode = previousExitCode;
        }

        expect(events).toEqual(["root effect", "other root effect", "root cleanup", "other root cleanup"]);
    });

    it.each(ROOT_UNMOUNTS)("runs each cleanup once when the app unmounts its root $when", async (unmount) => {
        const events: string[] = [];
        const { application, root } = await renderQuittingApplication(events, { onShutdown: unmount.onShutdown });
        await act(() => unmount.beforeQuit?.(root));
        await quitAndWait(application);
        await act(() => unmount.afterQuit?.(root));
        expect(events).toEqual(unmount.events);
    });

    it.each(["content", "root"])("runs the other cleanups when the %s cleanup throws", async (throwing) => {
        const events: string[] = [];
        const onUncaughtError = vi.fn();
        const { application } = await renderQuittingApplication(events, { throwing, onUncaughtError });
        application.quit();
        await vi.waitFor(() => expect(Gio.Application.getDefault()).toBeNull());
        expect(events).toEqual(ALL_CLEANUPS);
        expect(onUncaughtError).toHaveBeenCalledOnce();
    });
});

describe("render - Application quit cleanups", () => {
    it("run inside the application element while the application is still registered", async () => {
        const seen: unknown[] = [];
        const appRef = createRef<Adw.Application>();

        const onCleanup = (): void => {
            const application = Gio.Application.getDefault();
            seen.push(application === appRef.current, application?.getIsRegistered(), application?.getDbusConnection());
        };

        await act(() => {
            createMountedRoot().render(
                <AdwApplication ref={appRef} applicationId={uniqueAppId()} flags={Gio.ApplicationFlags.NON_UNIQUE}>
                    <AdwApplicationWindow>
                        <Cleanup onCleanup={onCleanup} />
                    </AdwApplicationWindow>
                </AdwApplication>,
            );
        });

        await quitAndWait(requireApplication(appRef.current));
        expect(seen).toEqual([true, true, expect.any(Gio.DBusConnection)]);
    });

    it("run in a layout effect while the application still has its window, like its shutdown handler", async () => {
        const counts: number[] = [];
        const appRef = createRef<Adw.Application>();

        await act(() => {
            createMountedRoot().render(
                <AdwApplication
                    ref={appRef}
                    applicationId={uniqueAppId()}
                    flags={Gio.ApplicationFlags.NON_UNIQUE}
                    onShutdown={(application) => counts.push(application.getWindows().length)}
                >
                    <AdwApplicationWindow>
                        <WindowCount counts={counts} />
                    </AdwApplicationWindow>
                </AdwApplication>,
            );
        });

        const application = requireApplication(appRef.current);
        await quitAndWait(application);
        expect(counts).toEqual([1, 1]);
        expect(application.getWindows()).toEqual([]);
    });

    it("run above the application element after its run ends, where settings, files and D-Bus still work", async () => {
        const seen: unknown[] = [];
        const appRef = createRef<Adw.Application>();
        const rendered: { application: Adw.Application | null } = { application: null };
        const directory = mkdtempSync(join(tmpdir(), "gtkx-quit-cleanup-"));
        const path = join(directory, "saved");

        const onCleanup = (): void => {
            const settings = Gio.Settings.new("org.gtk.gtk4.Settings.FileChooser");
            settings.setBoolean("show-hidden", true);
            writeFileSync(path, "saved");

            const reply = Gio.busGetSync(Gio.BusType.SESSION, null).callSync(
                "org.freedesktop.DBus",
                "/org/freedesktop/DBus",
                "org.freedesktop.DBus",
                "GetId",
                null,
                null,
                Gio.DBusCallFlags.NONE,
                1000,
                null,
            );

            seen.push(
                Gio.Application.getDefault(),
                rendered.application?.getIsRegistered(),
                settings.getBoolean("show-hidden"),
                readFileSync(path, "utf8"),
                reply.getTypeString(),
            );
        };

        await act(() => {
            createMountedRoot().render(
                <Cleanup onCleanup={onCleanup}>
                    <AdwApplication ref={appRef} applicationId={uniqueAppId()} flags={Gio.ApplicationFlags.NON_UNIQUE}>
                        <AdwApplicationWindow />
                    </AdwApplication>
                </Cleanup>,
            );
        });

        rendered.application = requireApplication(appRef.current);

        try {
            await quitAndWait(rendered.application);
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }

        expect(seen).toEqual([null, false, true, "saved", "(s)"]);
    });
});

describe("an application that quits without React", () => {
    const runWithWindow = async (application: Gtk.Application): Promise<Gtk.Window> => {
        const window = new Gtk.ApplicationWindow();
        application.on("activate", () => application.addWindow(window));
        const completion = application.runAsync(null);
        application.quit();
        await completion;

        return window;
    };

    it("still has its window in a shutdown handler, and lets go of it afterwards", async () => {
        const application = new Gtk.Application({
            applicationId: uniqueAppId(),
            flags: Gio.ApplicationFlags.NON_UNIQUE,
        });

        const seen: unknown[] = [];
        application.on("shutdown", () => seen.push(application.getWindows(), application.getActiveWindow()));
        const window = await runWithWindow(application);
        expect(seen).toEqual([[window], window]);
        expect(window.getApplication()).toBeNull();
        window.destroy();
    });

    it("still has its window when a subclass shuts down", async () => {
        const seen: unknown[] = [];

        class ClosingApplication extends Gtk.Application {
            protected override vfuncShutdown(): void {
                seen.push(this.getWindows());
                super.vfuncShutdown();
            }
        }

        registerClass(ClosingApplication);

        const application = new ClosingApplication({
            applicationId: uniqueAppId(),
            flags: Gio.ApplicationFlags.NON_UNIQUE,
        });

        const window = await runWithWindow(application);
        expect(seen).toEqual([[window]]);
        expect(window.getApplication()).toBeNull();
        window.destroy();
    });
});
