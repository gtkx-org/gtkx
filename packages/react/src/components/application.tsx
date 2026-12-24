import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { APPLICATION_ID_IN_USE, error, getProgramName, pickBy } from "@gtkx/utils";
import {
    type Context,
    createContext,
    type ElementType,
    type ReactNode,
    type Ref,
    use,
    useLayoutEffect,
    useRef,
    useState,
} from "react";
import {
    applicationId as configuredApplicationId,
    resourceBasePath as defaultResourceBasePath,
} from "virtual:gtkx-config";
import { ApplicationContext } from "../hooks/use-application.js";
import { useMergedRef } from "../hooks/use-merged-refs.js";
import { reconciler } from "../reconciler/host-config.js";
import { onQuit, quit } from "../reconciler/root.js";
import { addAppIconSearchPath } from "../utils/app-icons.js";
import { createPortaledComponent } from "./portaled.js";

type ApplicationComponentProps = {
    applicationId?: string | null | undefined;
    children?: ReactNode | undefined;
    ref?: Ref<Gtk.Application | null> | undefined;
    resourceBasePath?: string | null | undefined;
};

type ApplicationFailure = { error: unknown };

type ApplicationLifecycle = {
    application: Gtk.Application;
    activated: boolean;
    generation: number;
    hasCommitted: boolean;
    isMounted: boolean;
    isQuitting: boolean;
    settled: boolean;
    releaseStartup: (() => void) | null;
};

/** The ID of the application elements below that are given none. */
const DefaultApplicationIdContext: Context<string> = createContext(configuredApplicationId);

const POST_ACTIVATE_PROPS = new Set(["menubar"]);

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

const useApplicationLifecycle = (
    application: Gtk.Application | null,
    activated: boolean,
    setActivated: (isActivated: boolean) => void,
    setFailure: (failure: ApplicationFailure) => void,
    applicationId: string | null,
): void => {
    const currentLifecycle = useRef<ApplicationLifecycle | null>(null);

    useLayoutEffect(() => {
        if (!application) {
            return;
        }

        const previous = currentLifecycle.current;
        const lifecycle =
            previous?.application === application && !previous.settled
                ? previous
                : {
                      application,
                      activated: false,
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

        const onActivate = (): void => {
            if (lifecycle.settled) {
                lifecycle.generation += 1;
                lifecycle.settled = false;
            }

            holdForStartup(lifecycle);
            lifecycle.activated = true;
            setActivated(true);
        };
        const onShutdown = (): void => {
            lifecycle.activated = false;
            lifecycle.hasCommitted = false;
            lifecycle.settled = true;
            lifecycle.releaseStartup?.();
            reconciler.flushSyncFromReconciler(() => setActivated(false));
        };
        application.on("startup", addAppIcons);
        application.on("activate", onActivate);
        application.on("open", onActivate);
        application.on("shutdown", onShutdown);
        const stopWatchingQuit = onQuit(() => {
            lifecycle.isQuitting = true;
        });

        if (lifecycle === previous) {
            if (lifecycle.activated) {
                holdForStartup(lifecycle);
            }

            setActivated(lifecycle.activated);
        } else {
            const settle = (): void => {
                lifecycle.settled = true;
                lifecycle.activated = false;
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

            startApplication(lifecycle, applicationId, onComplete, (cause) => {
                settle();

                if (lifecycle.isMounted) {
                    reconciler.flushSyncFromReconciler(() => setFailure({ error: cause }));
                } else {
                    process.exitCode = 1;
                    error("Application shutdown failed:", cause);
                }
            });
        }

        return () => {
            lifecycle.isMounted = false;
            application.off("startup", addAppIcons);
            application.off("activate", onActivate);
            application.off("open", onActivate);
            application.off("shutdown", onShutdown);
            stopWatchingQuit();
            lifecycle.releaseStartup?.();

            if (lifecycle.settled || lifecycle.isQuitting) {
                application.quit();
            }

            setActivated(false);
        };
    }, [application, setActivated, setFailure, applicationId]);

    useLayoutEffect(() => {
        const lifecycle = currentLifecycle.current;

        if (activated && lifecycle?.application === application) {
            lifecycle.hasCommitted = true;
            lifecycle.releaseStartup?.();
        }
    }, [activated, application]);
};

const applicationChildren = (application: Gtk.Application | null, children: ReactNode): ReactNode => {
    if (!application) {
        return null;
    }

    return <ApplicationContext.Provider value={application}>{children}</ApplicationContext.Provider>;
};

const createApplicationElement = (Component: ElementType): ((props: ApplicationComponentProps) => ReactNode) => {
    const ApplicationElement = ({
        applicationId = use(DefaultApplicationIdContext),
        children,
        ref,
        resourceBasePath = defaultResourceBasePath,
        ...rest
    }: ApplicationComponentProps): ReactNode => {
        const [application, setApplication] = useState<Gtk.Application | null>(null);
        const [activated, setActivated] = useState(false);
        const [failure, setFailure] = useState<ApplicationFailure | null>(null);
        useApplicationLifecycle(application, activated, setActivated, setFailure, applicationId);
        const mergedRef = useMergedRef(ref, setApplication);
        const appliedProps = activated ? rest : pickBy(rest, (_value, key) => !POST_ACTIVATE_PROPS.has(key));

        if (failure) {
            throw failure.error;
        }

        return (
            <Component
                ref={mergedRef}
                applicationId={applicationId}
                {...appliedProps}
                resourceBasePath={resourceBasePath}
            >
                {activated ? applicationChildren(application, children) : null}
            </Component>
        );
    };

    if (process.env.NODE_ENV !== "production") {
        ApplicationElement.displayName = typeof Component === "string" ? Component : Component.displayName;
    }

    return ApplicationElement;
};

const createApplicationComponent = (Component: ElementType): ((props: unknown) => ReactNode) =>
    createPortaledComponent(createApplicationElement(Component));

/** @internal */
export { createApplicationComponent, DefaultApplicationIdContext };
