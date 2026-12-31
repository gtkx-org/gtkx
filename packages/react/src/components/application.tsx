import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { APPLICATION_ID_IN_USE, error, getProgramName, pickBy } from "@gtkx/utils";
import {
    type Context,
    createContext,
    type ReactNode,
    type Ref,
    use,
    useCallback,
    useInsertionEffect,
    useLayoutEffect,
    useRef,
    useState,
} from "react";
import {
    applicationId as configuredApplicationId,
    resourceBasePath as defaultResourceBasePath,
} from "virtual:gtkx-config";
import type { Props } from "../reconciler/registry.js";
import { ApplicationContext } from "../hooks/use-application.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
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
type ApplicationStage = "idle" | "started" | "activated";

type ApplicationLifecycle = {
    application: Gtk.Application;
    generation: number;
    hasCommitted: boolean;
    isMounted: boolean;
    isQuitting: boolean;
    settled: boolean;
    releaseStartup: (() => void) | null;
};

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

const createLifecycle = (application: Gtk.Application): ApplicationLifecycle => {
    const { applicationId } = application;

    if (applicationId !== null && isApplicationIdInUse(application, applicationId)) {
        throw applicationIdInUseError(applicationId);
    }

    return {
        application,
        generation: 0,
        hasCommitted: false,
        isMounted: true,
        isQuitting: false,
        settled: false,
        releaseStartup: null,
    };
};

const settleLifecycle = (lifecycle: ApplicationLifecycle): void => {
    lifecycle.settled = true;
    lifecycle.releaseStartup?.();

    if (!lifecycle.isMounted) {
        lifecycle.application.quit();
    }
};

const completeRun = (lifecycle: ApplicationLifecycle): void => {
    const hasShutDown = lifecycle.settled;
    settleLifecycle(lifecycle);

    if (lifecycle.isMounted || hasShutDown) {
        reconciler.flushSyncFromReconciler(quit);
    }
};

const startApplication = (
    lifecycle: ApplicationLifecycle,
    setFailure: (failure: ApplicationFailure) => void,
): void => {
    const { application } = lifecycle;
    const completion = application.runAsync(commandLine(application.applicationId));
    const generation = lifecycle.generation;

    void completion.then(
        (exitStatus) => {
            if (isRemoteInstance(application)) {
                application.quit();
            }

            if (lifecycle.generation === generation) {
                completeRun(lifecycle);
            }

            if (exitStatus !== 0) {
                process.exitCode = exitStatus;
            }
        },
        (cause) => {
            const isCurrentRun = lifecycle.generation === generation;

            if (isCurrentRun) {
                settleLifecycle(lifecycle);
            }

            if (isCurrentRun && lifecycle.isMounted) {
                reconciler.flushSyncFromReconciler(() => setFailure({ error: cause }));
            } else {
                process.exitCode = 1;
                error("Application shutdown failed:", cause);
            }
        },
    );
};

const startAfterCommit = (
    lifecycle: ApplicationLifecycle,
    setFailure: (failure: ApplicationFailure) => void,
): void => {
    queueMicrotask(() => {
        reconciler.flushSyncFromReconciler(() => {
            if (lifecycle.isMounted) {
                startApplication(lifecycle, setFailure);
            } else {
                settleLifecycle(lifecycle);
            }
        });
    });
};

const followStage = (lifecycle: ApplicationLifecycle, setStage: (stage: ApplicationStage) => void): (() => void) => {
    const { application } = lifecycle;

    const onStartup = (): void => {
        addAppIcons();
        reconciler.flushSyncFromReconciler(() => setStage("started"));
    };

    const onActivate = (): void => {
        if (lifecycle.settled) {
            lifecycle.generation += 1;
            lifecycle.settled = false;
        }

        holdForStartup(lifecycle);
        setStage("activated");
    };

    const onShutdown = (): void => {
        lifecycle.hasCommitted = false;
        lifecycle.settled = true;
        lifecycle.releaseStartup?.();
        reconciler.flushSyncFromReconciler(() => setStage("idle"));
    };

    application.on("startup", onStartup);
    application.on("activate", onActivate);
    application.on("open", onActivate);
    application.on("shutdown", onShutdown);

    return () => {
        application.off("startup", onStartup);
        application.off("activate", onActivate);
        application.off("open", onActivate);
        application.off("shutdown", onShutdown);
    };
};

const useApplicationLifecycle = (
    application: Gtk.Application | null,
): { stage: ApplicationStage; failure: ApplicationFailure | null } => {
    const [stage, setStage] = useState<ApplicationStage>("idle");
    const [failure, setFailure] = useState<ApplicationFailure | null>(null);
    const currentLifecycle = useRef<ApplicationLifecycle | null>(null);

    useInsertionEffect(() => {
        if (!application) {
            return;
        }

        const lifecycle = createLifecycle(application);
        currentLifecycle.current = lifecycle;
        const stopFollowingStage = followStage(lifecycle, setStage);

        const stopWatchingQuit = onQuit(() => {
            lifecycle.isQuitting = true;
        });

        startAfterCommit(lifecycle, setFailure);

        return () => {
            lifecycle.isMounted = false;
            stopFollowingStage();
            stopWatchingQuit();
            lifecycle.releaseStartup?.();

            if (lifecycle.settled || lifecycle.isQuitting) {
                application.quit();
            }
        };
    }, [application]);

    useLayoutEffect(() => {
        const lifecycle = currentLifecycle.current;

        if (stage === "activated" && lifecycle !== null) {
            lifecycle.hasCommitted = true;
            lifecycle.releaseStartup?.();
        }
    }, [stage]);

    return { stage, failure };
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
        const { stage, failure } = useApplicationLifecycle(application);

        const keepApplication = useCallback((instance: Gtk.Application | null) => {
            if (instance !== null) {
                setApplication(instance);
            }
        }, []);

        const mergedRef = useMergedRef(ref, keepApplication);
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

export { createApplicationComponent, DefaultApplicationIdContext };
