import type * as Adw from "@gtkx/gi/adw";
import type { ParamListBase, StackNavigationState } from "@react-navigation/core";
import type { ReactNode, RefObject } from "react";
import { AdwNavigationPage, AdwNavigationView } from "@gtkx/jsx/adw";
import { useLatestRef } from "@gtkx/react/internal";
import { StackActions, useIsFocused } from "@react-navigation/core";
import { Activity, useCallback, useEffect, useLayoutEffect, useReducer, useRef } from "react";
import type { Describe } from "./stack-pages.js";
import type { OptionsByKey } from "./sync-navigation-stack.js";
import type { TransitionEvent } from "./transition-events.js";
import type { StackDescriptor, StackDescriptorMap, StackNavigationConfig, StackNavigationHelpers } from "./types.js";
import { useHasLoaded } from "../shared/use-has-loaded.js";
import { useDialogOrder } from "./dialog-order.js";
import { getPageRoutes, usePresentations } from "./page-state.js";
import { StackDialog } from "./stack-dialog.js";
import { StackPageContent } from "./stack-page-content.js";
import { useStackPages } from "./stack-pages.js";
import { countPoppedRoutes, syncNavigationStack } from "./sync-navigation-stack.js";
import { useTransitionEvents } from "./transition-events.js";

type ViewRef = RefObject<Adw.NavigationView | null>;

type StackViewProps = StackNavigationConfig & {
    state: StackNavigationState<ParamListBase>;
    navigation: StackNavigationHelpers;
    descriptors: StackDescriptorMap;
    describe: Describe;
    offset?: number;
};

type StackPageProps = {
    descriptor: StackDescriptor;
    previous?: StackDescriptor;
    onTransition: (event: TransitionEvent) => void;
    onHidden: (key: string) => void;
};

type StackSyncOptions = {
    viewRef: ViewRef;
    state: StackNavigationState<ParamListBase>;
    options: RefObject<OptionsByKey>;
    offset: number;
    syncRequest: number;
    onSync: () => void;
};

type PoppedHandlerOptions = {
    viewRef: ViewRef;
    navigation: StackNavigationHelpers;
    descriptors: StackDescriptorMap;
    offset: number;
    requestSync: () => void;
};

const previousDescriptor = (
    state: StackNavigationState<ParamListBase>,
    descriptors: StackDescriptorMap,
    key: string,
    offset: number,
): StackDescriptor | undefined => {
    const index = state.routes.findIndex((route) => route.key === key);
    const previousKey = index > offset ? state.routes[index - 1]?.key : undefined;

    return previousKey === undefined ? undefined : descriptors[previousKey];
};

const useStackSync = (
    { viewRef, state, options, offset, syncRequest, onSync }: StackSyncOptions,
    isInitial: boolean,
): void => {
    useLayoutEffect(() => {
        const view = viewRef.current;

        if (view === null) {
            return;
        }

        const desired = state.routes.slice(offset).map((route) => route.key);
        onSync();
        syncNavigationStack(view, desired, options.current, isInitial);
    }, [viewRef, state, options, offset, syncRequest, onSync, isInitial]);
};

const SyncBeforeScreens = (props: StackSyncOptions): ReactNode => {
    useStackSync(props, false);

    return null;
};

const usePoppedHandler = ({
    viewRef,
    navigation,
    descriptors,
    offset,
    requestSync,
}: PoppedHandlerOptions): (() => void) => {
    const navigationRef = useLatestRef(navigation);
    const descriptorsRef = useLatestRef(descriptors);
    const isScheduledRef = useRef(false);

    return useCallback(() => {
        if (isScheduledRef.current) {
            return;
        }

        isScheduledRef.current = true;

        queueMicrotask(() => {
            isScheduledRef.current = false;
            const view = viewRef.current;
            const state = navigationRef.current.getState();
            const routes = getPageRoutes(state.routes, descriptorsRef.current);
            const count = view === null ? 0 : countPoppedRoutes(view, routes, offset);

            if (count > 0) {
                navigationRef.current.dispatch({
                    ...StackActions.pop(count),
                    source: routes.at(-1)?.key,
                    target: state.key,
                });

                requestSync();
            }
        });
    }, [viewRef, navigationRef, descriptorsRef, offset, requestSync]);
};

const StackPage = ({ descriptor, previous, onTransition, onHidden }: StackPageProps): ReactNode => {
    const { route, options } = descriptor;
    const pageRef = useRef<Adw.NavigationPage | null>(null);

    const emit = (type: TransitionEvent["type"], isClosing: boolean): void => {
        onTransition({ type, data: { closing: isClosing }, target: route.key });
    };

    useEffect(() => {
        const page = pageRef.current;

        if (page !== null && !page.getMapped()) {
            onHidden(route.key);
        }
    });

    return (
        <AdwNavigationPage
            ref={pageRef}
            tag={route.key}
            title={options.title ?? route.name}
            canPop={options.canPop ?? true}
            onShowing={() => {
                emit("transitionStart", false);
            }}
            onHiding={() => {
                emit("transitionStart", true);
            }}
            onShown={() => {
                emit("transitionEnd", false);
            }}
            onHidden={() => {
                emit("transitionEnd", true);
                onHidden(route.key);
            }}
        >
            <StackPageContent descriptor={descriptor} previous={previous} />
        </AdwNavigationPage>
    );
};

const StackView = (props: StackViewProps): ReactNode => {
    const { state, navigation, descriptors, describe, popOnEscape = true, offset = 0 } = props;
    const { pageState, dialogs } = usePresentations(state, descriptors, describe);
    const canPresent = useHasLoaded(useIsFocused());
    const trackDialog = useDialogOrder(dialogs.map(({ route }) => route.key));
    const viewRef = useRef<Adw.NavigationView | null>(null);
    const { pages, release } = useStackPages(pageState, descriptors, describe, offset);
    const options = useLatestRef<OptionsByKey>(Object.fromEntries(pages.map((page) => [page.route.key, page.options])));
    const [syncRequest, requestSync] = useReducer((count: number) => count + 1, 0);
    const onPopped = usePoppedHandler({ viewRef, navigation, descriptors, offset, requestSync });
    const { emit, holdUntilEffects } = useTransitionEvents(navigation);
    const sync = { viewRef, state: pageState, options, offset, syncRequest, onSync: holdUntilEffects };
    useStackSync(sync, true);

    return (
        <>
            <SyncBeforeScreens {...sync} />
            <AdwNavigationView ref={viewRef} popOnEscape={popOnEscape} onPopped={onPopped}>
                {pages.map((descriptor) => (
                    <StackPage
                        key={descriptor.route.key}
                        descriptor={descriptor}
                        previous={previousDescriptor(state, descriptors, descriptor.route.key, offset)}
                        onTransition={emit}
                        onHidden={release}
                    />
                ))}
            </AdwNavigationView>
            {dialogs.map((descriptor) => (
                <Activity
                    key={descriptor.route.key}
                    mode={canPresent && descriptors[descriptor.route.key] !== undefined ? "visible" : "hidden"}
                >
                    <StackDialog
                        descriptor={descriptor}
                        previous={previousDescriptor(state, descriptors, descriptor.route.key, offset)}
                        navigation={navigation}
                        popOnEscape={popOnEscape}
                        trackDialog={trackDialog}
                    />
                </Activity>
            ))}
        </>
    );
};

export { StackView };
