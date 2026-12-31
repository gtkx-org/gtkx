import type { Root } from "@gtkx/react";
import type { ReactNode } from "react";
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction } from "@gtkx/jsx/gio";
import { createRoot, rootElement, useApplication } from "@gtkx/react";
import { act } from "@gtkx/testing";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { StrictMode, useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { startApplicationOwner, startWaitingLaunch, stopApplicationOwners } from "../helpers/application-owner.js";
import { createAppIdFactory } from "../helpers/unique-name.js";

type LoggedProps = { events: string[]; name: string };

const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CLI = fileURLToPath(new URL("../../../cli/bin/gtkx.js", import.meta.url));
const HELP_FIXTURE = "tests/fixtures/application-help.tsx";
const HELP_OUTPUT = "out-tsc/application-help";
const SERVICE_FLAGS = Gio.ApplicationFlags.NON_UNIQUE | Gio.ApplicationFlags.IS_SERVICE;
const run = promisify(execFile);
const uniqueAppId = createAppIdFactory("org.gtkx.applicationstartuptest");
const mounted: Root[] = [];

const Logged = ({ events, name }: LoggedProps): ReactNode => {
    const application = useApplication();

    useEffect(() => {
        events.push(`${name} mounted, registered: ${String(application.getIsRegistered())}`);

        return () => {
            events.push(`${name} unmounted`);
        };
    }, [application, events, name]);

    return null;
};

const LoggedAction = ({ events, name }: LoggedProps): ReactNode => {
    const application = useApplication();

    return (
        <GSimpleAction
            name={name}
            onActivate={() => {
                events.push(`${name} in ${application.getApplicationId() ?? "no application"}`);
            }}
        />
    );
};

const renderApplication = async (element: ReactNode): Promise<void> => {
    const root = createRoot({ ...rootElement });
    mounted.push(root);

    await act(() => {
        root.render(element);
    });
};

const runningApplication = (): Gio.Application => {
    const application = Gio.Application.getDefault();

    if (application === null) {
        throw new Error("No application is running");
    }

    return application;
};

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

describe("render - Application startup children", () => {
    it("mount when a service starts, and its children once it activates", async () => {
        const events: string[] = [];

        await renderApplication(
            <AdwApplication
                applicationId={uniqueAppId()}
                flags={SERVICE_FLAGS}
                onStartup={() => events.push("startup")}
                onActivate={() => events.push("activate")}
                startupChildren={<Logged events={events} name="service" />}
            >
                <AdwApplicationWindow>
                    <Logged events={events} name="content" />
                </AdwApplicationWindow>
            </AdwApplication>,
        );

        expect(events).toEqual(["startup", "service mounted, registered: true"]);
        await act(() => runningApplication().activate());
        expect(events.slice(2)).toEqual(["activate", "content mounted, registered: true"]);
    });

    it("mount before an application activates, and unmount when it shuts down", async () => {
        const events: string[] = [];

        await renderApplication(
            <AdwApplication
                applicationId={uniqueAppId()}
                flags={Gio.ApplicationFlags.NON_UNIQUE}
                onActivate={() => events.push("activate")}
                onShutdown={() => events.push("shutdown")}
                startupChildren={<Logged events={events} name="service" />}
            >
                <AdwApplicationWindow />
            </AdwApplication>,
        );

        await act(() => runningApplication().quit());
        expect(events).toEqual(["service mounted, registered: true", "activate", "shutdown", "service unmounted"]);
    });

    it("keep a service running until it quits with a hold they take", async () => {
        const Hold = (): ReactNode => {
            const application = useApplication();

            useEffect(() => {
                application.hold();

                return () => {
                    application.release();
                };
            }, [application]);

            return null;
        };

        await renderApplication(
            <StrictMode>
                <AdwApplication applicationId={uniqueAppId()} flags={SERVICE_FLAGS} startupChildren={<Hold />} />
            </StrictMode>,
        );

        const application = runningApplication();

        await act(() => {
            application.hold();
            application.release();
        });

        expect(Gio.Application.getDefault()).toBe(application);
        await act(() => application.quit());
        expect(Gio.Application.getDefault()).toBeNull();
    });
});

describe("render - Application actions", () => {
    it("take the application from useApplication, as its menu bar does", async () => {
        const events: string[] = [];
        const applicationId = uniqueAppId();

        await renderApplication(
            <AdwApplication
                applicationId={applicationId}
                flags={Gio.ApplicationFlags.NON_UNIQUE}
                actions={<LoggedAction events={events} name="ping" />}
                menubar={
                    <GMenu>
                        <Logged events={events} name="menubar" />
                    </GMenu>
                }
            >
                <AdwApplicationWindow />
            </AdwApplication>,
        );

        runningApplication().activateAction("ping", null);
        expect(events).toEqual(["menubar mounted, registered: true", `ping in ${applicationId}`]);
    });

    it("exist when a service starts and when the application activates", async () => {
        const events: string[] = [];
        const applicationId = uniqueAppId();

        await renderApplication(
            <AdwApplication
                applicationId={applicationId}
                flags={SERVICE_FLAGS}
                actions={<LoggedAction events={events} name="ping" />}
                onActivate={(application) => application.activateAction("ping", null)}
            />,
        );

        runningApplication().activateAction("ping", null);
        await act(() => runningApplication().activate());
        expect(events).toEqual([`ping in ${applicationId}`, `ping in ${applicationId}`]);
    });

    it("exist when the first launch activates the application or handles its command line", async () => {
        const events: string[] = [];
        const applicationId = uniqueAppId();

        await renderApplication(
            <AdwApplication
                applicationId={applicationId}
                flags={Gio.ApplicationFlags.NON_UNIQUE | Gio.ApplicationFlags.HANDLES_COMMAND_LINE}
                actions={<LoggedAction events={events} name="ping" />}
                onCommandLine={(_commandLine, application) => {
                    application.activateAction("ping", null);
                    application.activate();

                    return 0;
                }}
                onActivate={(application) => application.activateAction("ping", null)}
            >
                <AdwApplicationWindow />
            </AdwApplication>,
        );

        expect(events).toEqual([`ping in ${applicationId}`, `ping in ${applicationId}`]);
    });
});

describe("render - Application launches that do not start", () => {
    it("mount no actions, startup children or children while another process owns the application ID", async () => {
        const events: string[] = [];
        const applicationId = uniqueAppId();
        await startApplicationOwner(applicationId);

        await renderApplication(
            <AdwApplication
                applicationId={applicationId}
                actions={<Logged events={events} name="actions" />}
                startupChildren={<Logged events={events} name="service" />}
            >
                <Logged events={events} name="content" />
            </AdwApplication>,
        );

        expect(events).toEqual([]);
    });

    it.each<NodeJS.Signals>(["SIGINT", "SIGTERM"])(
        "end by %s while the running instance handles their command line",
        async (signal) => {
            const launch = await startWaitingLaunch(uniqueAppId());
            const exited = once(launch, "exit");
            launch.kill(signal);
            expect(await exited).toEqual([null, signal]);
        },
    );

    it("print the option context in --help and mount nothing", { timeout: 120_000 }, async () => {
        await run(process.execPath, [CLI, "build", HELP_FIXTURE, "--out", HELP_OUTPUT], { cwd: PACKAGE_ROOT });
        const { stdout } = await run(process.execPath, [`${HELP_OUTPUT}/bundle.mjs`, "--help"], { cwd: PACKAGE_ROOT });
        expect(stdout).toContain("[FILE…]");
        expect(stdout).toContain("Write Markdown notes kept as plain files.");
        expect(stdout).toContain("Notes are kept in the Documents folder.");
        expect(stdout).not.toContain("mounted");
    });
});
