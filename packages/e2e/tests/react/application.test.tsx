import type { Root, RootElement } from "@gtkx/react";
import type { ActionAccel, MainOption } from "@gtkx/react/internal";
import type { ReactNode, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GMenu, GMenuItem, GSimpleAction } from "@gtkx/jsx/gio";
import { GtkApplication, GtkApplicationWindow, GtkBox, GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";
import { createRoot, quit, rootElement, useApplication } from "@gtkx/react";
import { getInstanceType } from "@gtkx/runtime";
import { APPLICATION_ID_IN_USE } from "@gtkx/utils";
import { act, render, userEvent } from "@gtkx/testing";
import process from "node:process";
import { createRef, StrictMode, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startApplicationOwner, stopApplicationOwners } from "../helpers/application-owner.js";
import { createApplicationRenderer } from "../helpers/application-render.js";
import { createAppIdFactory } from "../helpers/unique-name.js";

type AccelsAppProps = {
    labelRef: RefObject<Gtk.Label | null>;
    entryRef: RefObject<Gtk.Entry | null>;
    actionAccels: ActionAccel[];
    actions: ReactNode;
    isAppScoped: boolean;
};

type ActivateHandler = (parameter: GLib.Variant | null) => void;

type Harness = {
    label: Gtk.Label;
    entry: Gtk.Entry;
    activations: (GLib.Variant | null)[];
};

type AccelsAppProps2 = {
    appRef: RefObject<Gtk.Application | null>;
    appId: string;
    actionAccels?: ActionAccel[];
    windowActions?: ReactNode;
    appActions?: ReactNode;
};

type Captured = {
    application: Gtk.Application | null;
};

type ProbeProps = { onCleanup: () => void };

type ProbeRoot = {
    root: Root;
    cleanups: { count: number };
    mount: () => Promise<void>;
};

type Teardown = {
    name: string;
    tearDown: (root: Root) => void;
};

const APP_FLAGS = Gio.ApplicationFlags.NON_UNIQUE;
const uniqueAppId = createAppIdFactory("org.gtkx.applicationtest");

const GREETING_OPTION: MainOption = {
    longName: "greeting",
    shortName: "g",
    arg: GLib.OptionArg.STRING,
    description: "Greeting to print",
    argDescription: "TEXT",
};

const COLOR_OPTION: MainOption = {
    longName: "color",
    arg: GLib.OptionArg.STRING,
    description: "Color to paint",
    argDescription: "NAME",
};

const APP_FLAGS2 = Gio.ApplicationFlags.NON_UNIQUE;
const uniqueAppId2 = createAppIdFactory("org.gtkx.accelkeyboard");
const APP_FLAGS3 = Gio.ApplicationFlags.NON_UNIQUE;
const uniqueAppId3 = createAppIdFactory("org.gtkx.actionaccelstest");
const noop = (): null => null;
const newWindowAction = <GSimpleAction name="new" onActivate={noop} />;
const renderApplication = createApplicationRenderer("org.gtkx.useapplicationtest");
const uniqueAppId4 = createAppIdFactory("org.gtkx.remoteapp");
const mounted: Root[] = [];

const ROOT_TEARDOWNS: Teardown[] = [
    {
        name: "unmount",
        tearDown: (root) => {
            root.unmount();
        },
    },
    {
        name: "a render of null",
        tearDown: (root) => {
            root.render(null);
        },
    },
];

const TEARDOWNS: Teardown[] = [
    ...ROOT_TEARDOWNS,
    {
        name: "a previous quit",
        tearDown: () => {
            quit();
        },
    },
];

const requireWidget = <T,>(widget: T | null, name: string): T => {
    if (widget === null) {
        throw new Error(`${name} did not render`);
    }

    return widget;
};

const renderMenu = async (
    entries: { label: string; items: { label: string; action: string }[] }[],
): Promise<Gio.Menu> => {
    const ref = createRef<Gio.Menu>();
    const root = createRoot({ ...rootElement });
    mounted.push(root);
    await act(() => {
        root.render(
            <GMenu ref={ref}>
                {entries.map((entry) => (
                    <GMenuItem
                        key={entry.label}
                        label={entry.label}
                        submenu={
                            <GMenu>
                                {entry.items.map((item) => (
                                    <GMenuItem key={item.action} label={item.label} action={item.action} />
                                ))}
                            </GMenu>
                        }
                    />
                ))}
            </GMenu>,
        );
    });

    return requireWidget(ref.current, "Menubar");
};

const MenubarApp = ({
    appRef,
    appId,
    menubar,
}: {
    appRef: RefObject<Gtk.Application | null>;
    appId: string;
    menubar: Gio.MenuModel | null;
}): ReactNode => (
    <GtkApplication ref={appRef} applicationId={appId} flags={APP_FLAGS} menubar={menubar}>
        <GtkApplicationWindow defaultWidth={800} defaultHeight={600} />
    </GtkApplication>
);

const renderMenubar = async (
    ref: RefObject<Gtk.Application | null>,
    menubar: Gio.MenuModel | null,
): Promise<(next: Gio.MenuModel | null) => Promise<void>> => {
    const appId = uniqueAppId();

    const { rerender } = await render(<MenubarApp appRef={ref} appId={appId} menubar={menubar} />, {
        container: rootElement,
    });

    return (next) => rerender(<MenubarApp appRef={ref} appId={appId} menubar={next} />);
};

const renderApp = async (menubar: Gio.MenuModel | null): Promise<Gtk.Application> => {
    const ref = createRef<Gtk.Application>();
    await renderMenubar(ref, menubar);

    if (!ref.current) {
        throw new Error("Expected application instance");
    }

    return ref.current;
};

const OptionApp = ({
    appRef,
    appId,
    options,
    onLocalOptions,
}: {
    appRef: RefObject<Gtk.Application | null>;
    appId: string;
    options: MainOption[];
    onLocalOptions?: (options: GLib.VariantDict) => number;
}): ReactNode => (
    <GtkApplication
        ref={appRef}
        applicationId={appId}
        flags={APP_FLAGS}
        mainOptions={options}
        onHandleLocalOptions={onLocalOptions}
    >
        <GtkApplicationWindow defaultWidth={200} defaultHeight={100} />
    </GtkApplication>
);

const withArgv = async (args: string[], run: () => Promise<void>): Promise<void> => {
    const original = process.argv;
    process.argv = [...original.slice(0, 2), ...args];

    try {
        await run();
    } finally {
        process.argv = original;
    }
};

const renderOptions = async (
    ref: RefObject<Gtk.Application | null>,
    options: MainOption[],
): Promise<(next: MainOption[]) => Promise<void>> => {
    const appId = uniqueAppId();

    const { rerender } = await render(<OptionApp appRef={ref} appId={appId} options={options} />, {
        container: rootElement,
    });

    return (next) => rerender(<OptionApp appRef={ref} appId={appId} options={next} />);
};

const submenuSize = (application: Gtk.Application | null): number | undefined =>
    application?.getMenubar()?.getItemLink(0, "submenu")?.getNItems();

const parseGreeting = async (args: string[]): Promise<string[]> => {
    const parsed: string[] = [];
    const ref = createRef<Gtk.Application>();

    await withArgv(args, async () => {
        await render(
            <OptionApp
                appRef={ref}
                appId={uniqueAppId()}
                options={[GREETING_OPTION]}
                onLocalOptions={(options) => {
                    parsed.push(options.lookupValue("greeting", null)?.getString()[0] ?? "unregistered");

                    return -1;
                }}
            />,
            { container: rootElement },
        );
    });

    return parsed;
};

const fileMenu = (items: string[]): Promise<Gio.Menu> =>
    renderMenu([{ label: "File", items: items.map((label) => ({ label, action: `win.${label}` })) }]);

const AccelsApp = ({ labelRef, entryRef, actionAccels, actions, isAppScoped }: AccelsAppProps): ReactNode => (
    <GtkApplication
        applicationId={uniqueAppId2()}
        flags={APP_FLAGS2}
        actionAccels={actionAccels}
        actions={isAppScoped ? actions : undefined}
    >
        <GtkApplicationWindow defaultWidth={400} defaultHeight={300} actions={isAppScoped ? undefined : actions}>
            <GtkBox>
                <GtkLabel ref={labelRef} label="content" selectable />
                <GtkEntry ref={entryRef} text="editable content" />
            </GtkBox>
        </GtkApplicationWindow>
    </GtkApplication>
);

const renderHarness = async (
    accels: string[],
    detailedActionName: string,
    action: (onActivate: ActivateHandler) => ReactNode,
    isAppScoped = false,
): Promise<Harness> => {
    const labelRef = createRef<Gtk.Label>();
    const entryRef = createRef<Gtk.Entry>();
    const activations: (GLib.Variant | null)[] = [];
    const onActivate: ActivateHandler = (parameter) => {
        activations.push(parameter);
    };

    await render(
        <AccelsApp
            labelRef={labelRef}
            entryRef={entryRef}
            actionAccels={[{ detailedActionName, accels }]}
            actions={action(onActivate)}
            isAppScoped={isAppScoped}
        />,
        { container: rootElement },
    );

    return {
        label: requireWidget(labelRef.current, "label"),
        entry: requireWidget(entryRef.current, "entry"),
        activations,
    };
};

const simpleAction = (name: string) => (onActivate: ActivateHandler) => (
    <GSimpleAction name={name} onActivate={onActivate} />
);

const targetedAction = (name: string) => (onActivate: ActivateHandler) => (
    <GSimpleAction name={name} parameterType={GLib.VariantType.new("s")} onActivate={onActivate} />
);

const AccelsApp2 = ({ appRef, appId, actionAccels, windowActions, appActions }: AccelsAppProps2): ReactNode => (
    <GtkApplication
        ref={appRef}
        applicationId={appId}
        flags={APP_FLAGS3}
        actionAccels={actionAccels}
        actions={appActions}
    >
        <GtkApplicationWindow defaultWidth={800} defaultHeight={600} actions={windowActions} />
    </GtkApplication>
);

const renderAccels = (props: AccelsAppProps2) => render(<AccelsApp2 {...props} />, { container: rootElement });

const renderWinNewAccels = (appRef: RefObject<Gtk.Application | null>, appId: string) =>
    renderAccels({
        appRef,
        appId,
        actionAccels: [{ detailedActionName: "win.new", accels: ["<Control>n"] }],
        windowActions: newWindowAction,
    });

const Probe = () => {
    useApplication();

    return null;
};

const renderApplicationWithId = async (applicationId: string): Promise<Gtk.Application> => {
    const root = createRoot({ ...rootElement });
    mounted.push(root);
    const captured: Captured = { application: null };

    await act(() => {
        root.render(
            <GtkApplication
                applicationId={applicationId}
                ref={(application) => {
                    captured.application = application;
                }}
            >
                <GtkApplicationWindow defaultWidth={100} defaultHeight={100} />
            </GtkApplication>,
        );
    });

    return requireWidget(captured.application, "GtkApplication");
};

const Probe2 = ({ onCleanup }: ProbeProps): ReactNode => {
    useEffect(() => onCleanup, [onCleanup]);

    return <GtkLabel>probe</GtkLabel>;
};

const createProbeRoot = (): ProbeRoot => {
    const container: RootElement = { ...rootElement };
    const root = createRoot(container);
    const cleanups = { count: 0 };
    const onCleanup = (): void => {
        cleanups.count += 1;
    };

    return {
        root,
        cleanups,
        mount: async () => {
            await act(() => {
                root.render(<Probe2 onCleanup={onCleanup} />);
            });
        },
    };
};

describe("render - Application configured identity", () => {
    it("defaults the application ID and resource base path to the project configuration", async () => {
        const ref = createRef<Adw.Application>();

        await render(
            <AdwApplication ref={ref} flags={APP_FLAGS}>
                <AdwApplicationWindow defaultWidth={200} defaultHeight={100} />
            </AdwApplication>,
            { container: rootElement },
        );

        const application = requireWidget(ref.current, "Application");
        expect(application.getApplicationId()).toBe("org.gtkx.e2e");
        expect(application.getResourceBasePath()).toBe("/org/gtkx/e2e");
    });

    it("keeps the configured resource base path when the application ID is explicit", async () => {
        const ref = createRef<Adw.Application>();
        const applicationId = uniqueAppId();

        await render(
            <AdwApplication ref={ref} applicationId={applicationId} flags={APP_FLAGS}>
                <AdwApplicationWindow defaultWidth={200} defaultHeight={100} />
            </AdwApplication>,
            { container: rootElement },
        );

        const application = requireWidget(ref.current, "Application");
        expect(application.getApplicationId()).toBe(applicationId);
        expect(application.getResourceBasePath()).toBe("/org/gtkx/e2e");
    });

    it("honors an explicit resource base path", async () => {
        const ref = createRef<Adw.Application>();

        await render(
            <AdwApplication ref={ref} flags={APP_FLAGS} resourceBasePath="/org/gtkx/custom">
                <AdwApplicationWindow defaultWidth={200} defaultHeight={100} />
            </AdwApplication>,
            { container: rootElement },
        );

        const application = requireWidget(ref.current, "Application");
        expect(application.getApplicationId()).toBe("org.gtkx.e2e");
        expect(application.getResourceBasePath()).toBe("/org/gtkx/custom");
    });

    it("registers one managed type directly below the application class", async () => {
        const ref = createRef<Adw.Application>();

        await render(
            <AdwApplication ref={ref} flags={APP_FLAGS}>
                <AdwApplicationWindow defaultWidth={200} defaultHeight={100} />
            </AdwApplication>,
            { container: rootElement },
        );

        const application = requireWidget(ref.current, "Application");
        expect(GObject.typeParent(getInstanceType(application))).toBe(GObject.typeFromName("AdwApplication"));
    });
});

describe("render - Application", () => {
    describe("menubar slot", () => {
        it("sets menubar from a GMenu", async () => {
            const app = await renderApp(
                await renderMenu([
                    {
                        label: "File",
                        items: [
                            { label: "New", action: "win.new" },
                            { label: "Open", action: "win.open" },
                        ],
                    },
                    { label: "Edit", items: [{ label: "Cut", action: "win.cut" }] },
                ]),
            );

            const menubar = app.getMenubar();
            expect(menubar).not.toBeNull();
            expect(menubar?.getNItems()).toBe(2);
        });

        it("clears menubar when the GMenu is removed", async () => {
            const ref = createRef<Gtk.Application>();
            const rerender = await renderMenubar(ref, await fileMenu(["New"]));
            expect(ref.current?.getMenubar()).not.toBeNull();
            await rerender(null);
            expect(ref.current?.getMenubar()).toBeNull();
        });

        it("updates menubar when items change", async () => {
            const ref = createRef<Gtk.Application>();
            const rerender = await renderMenubar(ref, await fileMenu(["New", "Open"]));
            expect(submenuSize(ref.current)).toBe(2);
            await rerender(await fileMenu(["New", "Open", "Save"]));
            expect(submenuSize(ref.current)).toBe(3);
        });
    });
});

describe("render - Application main options", () => {
    it("registers options before the command line is parsed", async () => {
        expect(await parseGreeting(["--greeting=hello"])).toEqual(["hello"]);
    });

    it("accepts the short name of a registered option", async () => {
        expect(await parseGreeting(["-g", "hi"])).toEqual(["hi"]);
    });

    it("throws when the options change after they are applied", async () => {
        const ref = createRef<Gtk.Application>();
        const rerender = await renderOptions(ref, [GREETING_OPTION]);

        await expect(rerender([GREETING_OPTION, COLOR_OPTION])).rejects.toThrow();
    });

    it("accepts an equal list built again on the next render", async () => {
        const ref = createRef<Gtk.Application>();
        const rerender = await renderOptions(ref, [GREETING_OPTION]);
        const application = ref.current;
        await rerender([{ ...GREETING_OPTION }]);
        expect(ref.current).toBe(application);
    });

    it("reports a rejected asynchronous startup through React", async () => {
        const failure = new Error("Application options failed");

        await expect(
            render(
                <OptionApp
                    appRef={createRef<Gtk.Application>()}
                    appId={uniqueAppId()}
                    options={[]}
                    onLocalOptions={() => {
                        throw failure;
                    }}
                />,
                { container: rootElement },
            ),
        ).rejects.toThrow(failure);
        expect(Gio.Application.getDefault()).toBeNull();
    });

    it("preserves an early asynchronous exit status", async () => {
        const previousExitCode = process.exitCode;
        const ref = createRef<Gtk.Application>();
        const root = createRoot({ ...rootElement });
        mounted.push(root);

        try {
            await act(() => {
                root.render(<OptionApp appRef={ref} appId={uniqueAppId()} options={[]} onLocalOptions={() => 7} />);
            });

            expect(process.exitCode).toBe(7);
            expect(ref.current?.getWindows()).toHaveLength(0);

            await act(() => root.unmount());

            expect(Gio.Application.getDefault()).toBeNull();
        } finally {
            process.exitCode = previousExitCode;
        }
    });
});

describe("render - Application launched with files", () => {
    it("renders its windows when it starts by opening files instead of activating", async () => {
        const ref = createRef<Gtk.Application>();
        const opened: (string | null)[] = [];

        await withArgv(["/tmp/gtkx-open-probe.txt"], async () => {
            await render(
                <GtkApplication
                    ref={ref}
                    applicationId={uniqueAppId()}
                    flags={Gio.ApplicationFlags.HANDLES_OPEN}
                    onOpen={(files) => {
                        opened.push(...files.map((file) => file.getBasename()));
                    }}
                >
                    <GtkApplicationWindow defaultWidth={200} defaultHeight={100} />
                </GtkApplication>,
                { container: rootElement },
            );
        });

        expect(opened).toEqual(["gtkx-open-probe.txt"]);
        expect(ref.current?.getWindows()).toHaveLength(1);
    });
});

describe("render - Application lifecycle", () => {
    it("opens and cleans up an application in StrictMode", async () => {
        const ref = createRef<Gtk.Application>();
        const root = createRoot({ ...rootElement });
        mounted.push(root);

        await act(() => {
            root.render(
                <StrictMode>
                    <GtkApplication ref={ref} applicationId={uniqueAppId()} flags={APP_FLAGS}>
                        <GtkApplicationWindow />
                    </GtkApplication>
                </StrictMode>,
            );
        });

        const application = requireWidget(ref.current, "Application");
        expect(application.getWindows()).toHaveLength(1);

        await act(() => root.unmount());

        expect(application.getWindows()).toHaveLength(0);
        expect(Gio.Application.getDefault()).toBeNull();
    });

    it("exits after committing children without a window", async () => {
        const events: string[] = [];
        const root = createRoot({ ...rootElement });
        mounted.push(root);
        const Child = (): null => {
            useEffect(() => {
                events.push("mounted");

                return () => {
                    events.push("cleaned up");
                };
            }, []);

            return null;
        };

        await act(() => {
            root.render(
                <AdwApplication
                    applicationId={uniqueAppId()}
                    flags={APP_FLAGS}
                    onShutdown={() => events.push("shutdown")}
                >
                    <Child />
                </AdwApplication>,
            );
        });

        expect(events).toEqual(["mounted", "shutdown", "cleaned up"]);
        expect(Gio.Application.getDefault()).toBeNull();
    });

    it("cleans up React children when its last window closes", async () => {
        const appRef = createRef<Adw.Application>();
        const windowRef = createRef<Adw.ApplicationWindow>();
        let cleanups = 0;
        let shutdowns = 0;
        const Window = (): ReactNode => {
            useEffect(
                () => () => {
                    cleanups += 1;
                },
                [],
            );

            return <AdwApplicationWindow ref={windowRef} />;
        };

        await render(
            <AdwApplication
                ref={appRef}
                applicationId={uniqueAppId()}
                flags={APP_FLAGS}
                onShutdown={() => {
                    shutdowns += 1;
                }}
            >
                <Window />
            </AdwApplication>,
            { container: rootElement },
        );
        const application = requireWidget(appRef.current, "Application");
        const window = requireWidget(windowRef.current, "Application window");

        expect(application.getWindows()).toHaveLength(1);
        expect(shutdowns).toBe(0);

        await act(() => window.close());

        expect(application.getWindows()).toHaveLength(0);
        expect(shutdowns).toBe(1);
        expect(cleanups).toBe(1);
        expect(Gio.Application.getDefault()).toBeNull();
    });

    it("runs its shutdown handler when quit closes its last window", async () => {
        const windowRef = createRef<Adw.ApplicationWindow>();
        let shutdowns = 0;

        await render(
            <AdwApplication
                applicationId={uniqueAppId()}
                flags={APP_FLAGS}
                onShutdown={() => {
                    shutdowns += 1;
                }}
            >
                <AdwApplicationWindow ref={windowRef} onCloseRequest={quit} />
            </AdwApplication>,
            { container: rootElement },
        );
        const window = requireWidget(windowRef.current, "Application window");

        await act(() => window.close());
        await vi.waitFor(() => expect(Gio.Application.getDefault()).toBeNull());

        expect(shutdowns).toBe(1);
    });

    it("ends a run its startup handler holds when quit unmounts it", async () => {
        const windowRef = createRef<Adw.ApplicationWindow>();
        let shutdowns = 0;

        await render(
            <AdwApplication
                applicationId={uniqueAppId()}
                flags={APP_FLAGS}
                onStartup={(application) => application.hold()}
                onShutdown={() => {
                    shutdowns += 1;
                }}
            >
                <AdwApplicationWindow ref={windowRef} onCloseRequest={quit} />
            </AdwApplication>,
            { container: rootElement },
        );
        const window = requireWidget(windowRef.current, "Application window");

        await act(() => window.close());
        await vi.waitFor(() => expect(Gio.Application.getDefault()).toBeNull());

        expect(shutdowns).toBe(1);
    });

    it("keeps a windowless application alive for work started by an effect", async () => {
        const appRef = createRef<Adw.Application>();
        const root = createRoot({ ...rootElement });
        mounted.push(root);
        let cleanups = 0;
        const BackgroundWork = (): null => {
            const application = useApplication();

            useEffect(() => {
                application.hold();

                return () => {
                    cleanups += 1;
                };
            }, [application]);

            return null;
        };

        await act(() => {
            root.render(
                <AdwApplication ref={appRef} applicationId={uniqueAppId()} flags={APP_FLAGS}>
                    <BackgroundWork />
                </AdwApplication>,
            );
        });
        const application = requireWidget(appRef.current, "Application");

        expect(Gio.Application.getDefault()).toBe(application);
        expect(cleanups).toBe(0);

        await act(() => application.release());

        expect(cleanups).toBe(1);
        expect(Gio.Application.getDefault()).toBeNull();
    });

    it.each(ROOT_TEARDOWNS)("preserves a background hold after $name", async ({ tearDown }) => {
        const appRef = createRef<Adw.Application>();
        const root = createRoot({ ...rootElement });
        mounted.push(root);
        let shutdowns = 0;

        await act(() => {
            root.render(
                <AdwApplication ref={appRef} applicationId={uniqueAppId()} flags={APP_FLAGS}>
                    <AdwApplicationWindow />
                </AdwApplication>,
            );
        });
        const application = requireWidget(appRef.current, "Application");
        application.on("shutdown", () => {
            shutdowns += 1;
        });
        application.hold();

        try {
            await act(() => tearDown(root));

            expect(application.getWindows()).toHaveLength(0);
            expect(shutdowns).toBe(0);
            expect(Gio.Application.getDefault()).toBe(application);
        } finally {
            await act(() => application.release());
        }

        expect(shutdowns).toBe(1);
        expect(Gio.Application.getDefault()).toBeNull();
    });

    it("releases its startup hold when rendering children fails", async () => {
        const failure = new Error("Application children failed");
        const BrokenChild = (): never => {
            throw failure;
        };

        await expect(
            render(
                <AdwApplication applicationId={uniqueAppId()} flags={APP_FLAGS}>
                    <BrokenChild />
                </AdwApplication>,
                { container: rootElement },
            ),
        ).rejects.toThrow(failure);

        expect(Gio.Application.getDefault()).toBeNull();
    });

    it("does not hold a service before it activates", async () => {
        const appRef = createRef<Adw.Application>();
        const root = createRoot({ ...rootElement });
        mounted.push(root);
        let activations = 0;

        await act(() => {
            root.render(
                <AdwApplication
                    ref={appRef}
                    applicationId={uniqueAppId()}
                    flags={APP_FLAGS | Gio.ApplicationFlags.IS_SERVICE}
                    onActivate={() => {
                        activations += 1;
                    }}
                >
                    <AdwApplicationWindow />
                </AdwApplication>,
            );
        });
        const application = requireWidget(appRef.current, "Application");

        expect(activations).toBe(0);
        expect(application.getWindows()).toHaveLength(0);

        await act(() => {
            application.hold();
            application.release();
        });

        expect(Gio.Application.getDefault()).toBeNull();
    });

    it("holds a service activation until its first window commits", async () => {
        const appRef = createRef<Adw.Application>();
        const root = createRoot({ ...rootElement });
        mounted.push(root);

        await act(() => {
            root.render(
                <AdwApplication
                    ref={appRef}
                    applicationId={uniqueAppId()}
                    flags={APP_FLAGS | Gio.ApplicationFlags.IS_SERVICE}
                >
                    <AdwApplicationWindow />
                </AdwApplication>,
            );
        });
        const application = requireWidget(appRef.current, "Application");

        await act(() => application.activate());

        expect(application.getWindows()).toHaveLength(1);

        await act(() => root.unmount());

        expect(Gio.Application.getDefault()).toBeNull();
    });

    it("handles a forced quit during activation before children commit", async () => {
        const appRef = createRef<Adw.Application>();
        const root = createRoot({ ...rootElement });
        mounted.push(root);

        await act(() => {
            root.render(
                <AdwApplication
                    ref={appRef}
                    applicationId={uniqueAppId()}
                    flags={APP_FLAGS}
                    onActivate={() => appRef.current?.quit()}
                >
                    <AdwApplicationWindow />
                </AdwApplication>,
            );
        });

        expect(appRef.current?.getWindows()).toHaveLength(0);
        expect(Gio.Application.getDefault()).toBeNull();
    });

    it.each(["after shutdown", "immediately"])("renders again when the application restarts %s", async (timing) => {
        const appRef = createRef<Adw.Application>();
        const root = createRoot({ ...rootElement });
        mounted.push(root);

        await act(() => {
            root.render(
                <AdwApplication ref={appRef} applicationId={uniqueAppId()} flags={APP_FLAGS}>
                    <AdwApplicationWindow />
                </AdwApplication>,
            );
        });
        const application = requireWidget(appRef.current, "Application");

        if (timing === "after shutdown") {
            await act(() => application.quit());
        }

        const { completion } = await act(() => {
            if (timing === "immediately") {
                application.quit();
            }

            return { completion: application.runAsync(["react-restart"]) };
        });
        expect(application.getWindows()).toHaveLength(1);
        expect(Gio.Application.getDefault()).toBe(application);

        application.hold();

        try {
            await act(() => root.unmount());

            expect(application.getWindows()).toHaveLength(0);
            expect(Gio.Application.getDefault()).toBe(application);
        } finally {
            await act(() => application.release());
        }

        await expect(completion).resolves.toBe(0);
        expect(Gio.Application.getDefault()).toBeNull();
    });
});

describe("userEvent.keyboard dispatches application accelerators", () => {
    it("activates a window-scoped action bound through actionAccels", async () => {
        const { label, activations } = await renderHarness(["<Control>s"], "win.save", simpleAction("save"));
        label.grabFocus();
        await userEvent.keyboard(label, "{Control>}s{/Control}");
        expect(activations).toHaveLength(1);
    });

    it("activates an application-scoped action bound through actionAccels", async () => {
        const harness = await renderHarness(["<Control>k"], "app.palette", simpleAction("palette"), true);
        harness.label.grabFocus();
        await userEvent.keyboard(harness.label, "{Control>}k{/Control}");
        expect(harness.activations).toHaveLength(1);
    });

    it("activates an accelerator carrying an action target", async () => {
        const harness = await renderHarness(["<Control><Shift>d"], "app.mode::dark", targetedAction("mode"), true);
        harness.label.grabFocus();
        await userEvent.keyboard(harness.label, "{Control>}{Shift>}d{/Shift}{/Control}");
        expect(harness.activations).toHaveLength(1);
        expect(harness.activations[0]?.getString()[0]).toBe("dark");
    });
});

describe("userEvent.keyboard prefers application accelerators over local shortcuts", () => {
    it("takes priority over a class shortcut on the focused widget", async () => {
        const { label, activations } = await renderHarness(["<Control>f"], "win.find", simpleAction("find"));
        label.grabFocus();
        await userEvent.keyboard(label, "{Control>}f{/Control}");
        expect(activations).toHaveLength(1);
    });

    it("takes priority over a shortcut on an editable's delegate", async () => {
        const action = simpleAction("select-all-items");
        const { entry, activations } = await renderHarness(["<Control>a"], "win.select-all-items", action);
        entry.grabFocus();
        entry.selectRegion(0, 0);
        await userEvent.keyboard(entry, "{Control>}a{/Control}");
        expect(activations).toHaveLength(1);
        expect(entry.getSelectionBounds()[0]).toBe(false);
    });

    it("leaves unbound key combinations to the widget's own shortcuts", async () => {
        const { entry, activations } = await renderHarness(["<Control>s"], "win.save", simpleAction("save"));
        entry.grabFocus();
        await userEvent.keyboard(entry, "{Control>}a{/Control}");
        expect(activations).toEqual([]);
        expect(entry.getSelectionBounds()[0]).toBe(true);
    });
});

describe("GtkApplication actionAccels", () => {
    it("binds window-scoped accels from the actionAccels prop", async () => {
        const ref = createRef<Gtk.Application>();
        await renderWinNewAccels(ref, uniqueAppId3());
        expect(ref.current?.getAccelsForAction("win.new")).toEqual(["<Control>n"]);
    });

    it("binds application-scoped accels with multiple accelerators", async () => {
        const ref = createRef<Gtk.Application>();

        await renderAccels({
            appRef: ref,
            appId: uniqueAppId3(),
            actionAccels: [{ detailedActionName: "app.quit", accels: ["<Control>q", "<Control>w"] }],
            appActions: <GSimpleAction name="quit" onActivate={noop} />,
        });

        expect(ref.current?.getAccelsForAction("app.quit")).toEqual(["<Control>q", "<Control>w"]);
    });

    it("clears accels when an entry is removed", async () => {
        const ref = createRef<Gtk.Application>();
        const appId = uniqueAppId3();
        const { rerender } = await renderWinNewAccels(ref, appId);
        expect(ref.current?.getAccelsForAction("win.new")).toEqual(["<Control>n"]);
        await rerender(<AccelsApp2 appRef={ref} appId={appId} actionAccels={[]} windowActions={newWindowAction} />);
        expect(ref.current?.getAccelsForAction("win.new")).toEqual([]);
    });
});

describe("useApplication", () => {
    it("returns the GTK application provided by ApplicationContext", async () => {
        let captured: unknown = "unset";

        const CapturingProbe = () => {
            const application = useApplication();

            useEffect(() => {
                captured = application;
            }, [application]);

            return <GtkApplicationWindow defaultWidth={100} defaultHeight={100} />;
        };

        await renderApplication(<CapturingProbe />);
        expect(captured).not.toBeNull();
        expect(typeof (captured as { register?: unknown }).register).toBe("function");
    });

    it("throws when the ApplicationContext value is null", async () => {
        await expect(render(<Probe />, { container: rootElement })).rejects.toThrow();
    });
});

afterEach(async () => {
    const roots = [...mounted];
    mounted.length = 0;

    for (const root of roots) {
        await act(() => {
            root.unmount();
        });
    }

    stopApplicationOwners();
});

describe("<GtkApplication> on an application ID another process already owns", () => {
    it("draws no window and unregisters when another process owns the application ID", async () => {
        const applicationId = uniqueAppId4();
        await startApplicationOwner(applicationId);
        const application = await renderApplicationWithId(applicationId);
        expect(application.getWindows()).toHaveLength(0);
        await expect.poll(() => application.getIsRegistered()).toBe(false);
    });

    it("opens a window when this process owns the application ID", async () => {
        const application = await renderApplicationWithId(uniqueAppId4());
        expect(application.getWindows()).toHaveLength(1);
    });
});

describe("<GtkApplication> on an application ID this process already holds", () => {
    it("throws instead of registering the ID a second time", async () => {
        const applicationId = uniqueAppId4();
        await renderApplicationWithId(applicationId);

        await expect(
            render(
                <GtkApplication applicationId={applicationId}>
                    <GtkApplicationWindow />
                </GtkApplication>,
                { container: rootElement },
            ),
        ).rejects.toMatchObject({ code: APPLICATION_ID_IN_USE });
    });
});

describe.each(TEARDOWNS)("quit after $name", (teardown) => {
    it("unmounts a root that was rendered again", async () => {
        const probe = createProbeRoot();
        await probe.mount();

        await act(() => {
            teardown.tearDown(probe.root);
        });

        expect(probe.cleanups.count).toBe(1);
        await probe.mount();
        probe.cleanups.count = 0;
        expect(await act(quit)).toBe(Gdk.EVENT_STOP);
        expect(probe.cleanups.count).toBe(1);
    });
});

describe("quit", () => {
    it("lets the originating signal propagate when nothing is mounted", async () => {
        const probe = createProbeRoot();
        await probe.mount();
        expect(await act(quit)).toBe(Gdk.EVENT_STOP);
        expect(await act(quit)).toBe(Gdk.EVENT_PROPAGATE);
    });
});
