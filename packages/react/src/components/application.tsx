import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { APPLICATION_ID_IN_USE, error, getProgramName, pickBy } from "@gtkx/utils";
import { type Context, createContext, type ReactNode, type Ref, use, useLayoutEffect, useRef, useState } from "react";
import {
    applicationId as configuredApplicationId,
    resourceBasePath as defaultResourceBasePath,
} from "virtual:gtkx-config";
import { ApplicationContext } from "../hooks/use-application.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import type { Props } from "../reconciler/registry.js";
import { reconciler } from "../reconciler/host-config.js";
import { onQuit, quit } from "../reconciler/root.js";
import { addAppIconSearchPath } from "../utils/app-icons.js";
import { nameComponent, type NamedComponent } from "./named-component.js";
import { createPortaledComponent } from "./portaled.js";

type ApplicationComponentProps = {
    applicationId?: string | null | undefined;
    children?: ReactNode | undefined;
    startupChildren?: ReactNode | undefined;
    ref?: Ref<Gtk.Application | null> | undefined;
    resourceBasePath?: string | null | undefined;
};

type ApplicationFailure = { error: unknown };

/** How far the run of an application has come, which decides what its element renders. */
type ApplicationStage = "idle" | "started" | "activated";

type ApplicationLifecycle = {
    application: Gtk.Application;
    stage: ApplicationStage;
    generation: number;
    hasCommitted: boolean;
    isMounted: boolean;
    isQuitting: boolean;
    settled: boolean;
    releaseStartup: (() => void) | null;
};

/** The ID of the application elements below that are given none. */
const DefaultApplicationIdContext: Context<string> = createContext(configuredApplicationId);

const STARTUP_PROPS = new Set(["actions", "menubar"]);

const holdForStartup = (lifecycle: ApplicationLifecycle): void => {
    if (lifecycle.hasCommitted || lifecycle.releaseStartup) {
        return;
    }

    lifecycle.application.hold();
    lifecycle.releaseStartup = (): void => {
        lifecycle.releaseStartup = null;
        lifecycle.application.release();
    };
};

const addAppIcons = (): void => {
    const display = Gdk.Display.getDefault();

    if (display !== null) {
        addAppIconSearchPath(Gtk.IconTheme.getForDisplay(display));
    }
};

const commandLine = (applicationId: string | null): string[] => [
    getProgramName(applicationId),
    ...process.argv.slice(2),
];

const isRemoteInstance = (application: Gtk.Application): boolean =>
    application.getIsRegistered() && application.getIsRemote();

const isApplicationIdInUse = (application: Gtk.Application, applicationId: string): boolean => {
    const current = Gtk.Application.getDefault();

    return (
        current !== null &&
        current !== application &&
        current.applicationId === applicationId &&
        current.getIsRegistered()
    );
};

const applicationIdInUseError = (applicationId: string): Error =>
    Object.assign(
        new Error(
            `Cannot start the application '${applicationId}' while another application in this process ` +
                "holds its ID. An application keeps its ID until it is destroyed, so keep one application element " +
                "mounted for the ID instead of mounting a new one.",
        ),
        { code: APPLICATION_ID_IN_USE },
    );

const startApplication = (
    lifecycle: ApplicationLifecycle,
    applicationId: string | null,
    onComplete: () => void,
    onFailure: (cause: unknown) => void,
): void => {
    const { application } = lifecycle;
    const completion = application.runAsync(commandLine(applicationId));
    const generation = lifecycle.generation;
    void completion.then(
        (exitStatus) => {
            if (isRemoteInstance(application)) {
                application.quit();
            }

            if (lifecycle.generation === generation) {
                onComplete();
            }

            if (exitStatus !== 0) {
                process.exitCode = exitStatus;
            }
        },
        (cause) => {
            if (lifecycle.generation === generation) {
                onFailure(cause);
            } else {
                process.exitCode = 1;
                error("Application shutdown failed:", cause);
            }
        },
    );
};

/**
 * Runs `start` once React has ended the commit in progress, during which it commits nothing else. What mounts when the
 * application starts is then in place before GLib activates the application, which it does right after `startup`.
 */
const runAfterCommit = (start: () => void): void => {
    queueMicrotask(() => {
        reconciler.flushSyncFromReconciler(start);
    });
};

const useApplicationLifecycle = (
    application: Gtk.Application | null,
    stage: ApplicationStage,
    setStage: (stage: ApplicationStage) => void,
    setFailure: (failure: ApplicationFailure) => void,
    applicationId: string | null,
): void => {
    const currentLifecycle = useRef<ApplicationLifecycle | null>(null);

    useLayoutEffect(() => {
        if (!application) {
            return;
        }

        const previous = currentLifecycle.current;
        const lifecycle: ApplicationLifecycle =
            previous?.application === application && !previous.settled
                ? previous
                : {
                      application,
                      stage: "idle",
                      generation: 0,
                      hasCommitted: false,
                      isMounted: true,
                      isQuitting: false,
                      settled: false,
                      releaseStartup: null,
                  };

        if (lifecycle !== previous && applicationId !== null && isApplicationIdInUse(application, applicationId)) {
            throw applicationIdInUseError(applicationId);
        }

        currentLifecycle.current = lifecycle;
        lifecycle.isMounted = true;

        const onStartup = (): void => {
            addAppIcons();
            lifecycle.stage = "started";
            reconciler.flushSyncFromReconciler(() => setStage("started"));
        };
        const onActivate = (): void => {
            if (lifecycle.settled) {
                lifecycle.generation += 1;
                lifecycle.settled = false;
            }

            holdForStartup(lifecycle);
            lifecycle.stage = "activated";
            setStage("activated");
        };
        const onShutdown = (): void => {
            lifecycle.stage = "idle";
            lifecycle.hasCommitted = false;
            lifecycle.settled = true;
            lifecycle.releaseStartup?.();
            reconciler.flushSyncFromReconciler(() => setStage("idle"));
        };
        application.on("startup", onStartup);
        application.on("activate", onActivate);
        application.on("open", onActivate);
        application.on("shutdown", onShutdown);
        const stopWatchingQuit = onQuit(() => {
            lifecycle.isQuitting = true;
        });

        if (lifecycle === previous) {
            if (lifecycle.stage === "activated") {
                holdForStartup(lifecycle);
            }

            setStage(lifecycle.stage);
        } else {
            const settle = (): void => {
                lifecycle.settled = true;
                lifecycle.stage = "idle";
                lifecycle.releaseStartup?.();

                if (!lifecycle.isMounted) {
                    application.quit();
                }
            };
            const onComplete = (): void => {
                const hasShutDown = lifecycle.settled;
                settle();

                if (lifecycle.isMounted || hasShutDown) {
                    reconciler.flushSyncFromReconciler(quit);
                }
            };
            const onFailure = (cause: unknown): void => {
                settle();

                if (lifecycle.isMounted) {
                    reconciler.flushSyncFromReconciler(() => setFailure({ error: cause }));
                } else {
                    process.exitCode = 1;
                    error("Application shutdown failed:", cause);
                }
            };

            runAfterCommit(() => {
                if (lifecycle.isMounted) {
                    startApplication(lifecycle, applicationId, onComplete, onFailure);
                } else {
                    settle();
                }
            });
        }

        return () => {
            lifecycle.isMounted = false;
            application.off("startup", onStartup);
            application.off("activate", onActivate);
            application.off("open", onActivate);
            application.off("shutdown", onShutdown);
            stopWatchingQuit();
            lifecycle.releaseStartup?.();

            if (lifecycle.settled || lifecycle.isQuitting) {
                application.quit();
            }

            setStage("idle");
        };
    }, [application, setStage, setFailure, applicationId]);

    useLayoutEffect(() => {
        const lifecycle = currentLifecycle.current;

        if (stage === "activated" && lifecycle?.application === application) {
            lifecycle.hasCommitted = true;
            lifecycle.releaseStartup?.();
        }
    }, [stage, application]);
};

const createApplicationElement = (Component: NamedComponent<Props>): NamedComponent<ApplicationComponentProps> => {
    const ApplicationElement = ({
        applicationId = use(DefaultApplicationIdContext),
        children,
        ref,
        resourceBasePath = defaultResourceBasePath,
        startupChildren,
        ...rest
    }: ApplicationComponentProps): ReactNode => {
        const [application, setApplication] = useState<Gtk.Application | null>(null);
        const [stage, setStage] = useState<ApplicationStage>("idle");
        const [failure, setFailure] = useState<ApplicationFailure | null>(null);
        useApplicationLifecycle(application, stage, setStage, setFailure, applicationId);
        const mergedRef = useMergedRef(ref, setApplication);
        const isStarted = stage !== "idle";
        const appliedProps = isStarted ? rest : pickBy(rest, (_value, key) => !STARTUP_PROPS.has(key));

        if (failure) {
            throw failure.error;
        }

        return (
            <ApplicationContext.Provider value={application}>
                {Component({
                    ref: mergedRef,
                    applicationId,
                    ...appliedProps,
                    resourceBasePath,
                    children: (
                        <>
                            {isStarted && startupChildren}
                            {stage === "activated" && children}
                        </>
                    ),
                })}
            </ApplicationContext.Provider>
        );
    };

    return nameComponent(ApplicationElement, Component.displayName);
};

const createApplicationComponent = (Component: NamedComponent<Props>): NamedComponent<ApplicationComponentProps> =>
    createPortaledComponent(createApplicationElement(Component));

/** @internal */
export { createApplicationComponent, DefaultApplicationIdContext };
