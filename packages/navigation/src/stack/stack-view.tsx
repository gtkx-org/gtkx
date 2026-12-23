import type * as Adw from "@gtkx/gi/adw";
import type { ParamListBase, StackNavigationState } from "@react-navigation/core";
import type { ReactNode, RefObject } from "react";
import { AdwNavigationPage, AdwNavigationView, AdwToolbarView } from "@gtkx/jsx/adw";
import { useLatestRef } from "@gtkx/react/internal";
import { NavigationProvider, StackActions } from "@react-navigation/core";
import { useCallback, useEffect, useReducer, useRef } from "react";
import type { Describe } from "./stack-pages.js";
import type { OptionsByKey } from "./sync-navigation-stack.js";
import type {
    StackDescriptor,
    StackDescriptorMap,
    StackNavigationConfig,
    StackNavigationEventMap,
    StackNavigationHelpers,
} from "./types.js";
import { HeaderBar } from "../shared/header-bar.js";
import { useStackPages } from "./stack-pages.js";
import { countPoppedRoutes, syncNavigationStack } from "./sync-navigation-stack.js";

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
    navigation: StackNavigationHelpers;
    onHidden: (key: string) => void;
};

type TransitionEvent = keyof StackNavigationEventMap;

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
    viewRef: ViewRef,
    state: StackNavigationState<ParamListBase>,
    options: RefObject<OptionsByKey>,
    offset: number,
    syncRequest: number,
): void => {
    const isInitialRef = useRef(true);

    useEffect(() => {
        const view = viewRef.current;

        if (view === null) {
            return;
        }

        const desired = state.routes.slice(offset).map((route) => route.key);
        syncNavigationStack(view, desired, options.current, isInitialRef.current);
        isInitialRef.current = false;
    }, [viewRef, state, options, offset, syncRequest]);
};

const usePoppedHandler = (
    viewRef: ViewRef,
    navigation: StackNavigationHelpers,
    offset: number,
    requestSync: () => void,
): (() => void) => {
    const navigationRef = useLatestRef(navigation);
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
            const count = view === null ? 0 : countPoppedRoutes(view, state, offset);

            if (count > 0) {
                navigationRef.current.dispatch({ ...StackActions.pop(count), target: state.key });
                requestSync();
            }
        });
    }, [viewRef, navigationRef, offset, requestSync]);
};

const StackPageContent = ({ descriptor, previous }: Omit<StackPageProps, "navigation" | "onHidden">): ReactNode => {
    const { route, options, navigation } = descriptor;

    const back = previous === undefined ? undefined : { title: previous.options.title ?? previous.route.name };

    const topBar =
        options.headerShown === false ? null : (
            <NavigationProvider route={route} navigation={navigation}>
                {options.header === undefined ? (
                    <HeaderBar options={options} showBackButton={options.headerBackVisible ?? true} />
                ) : (
                    options.header({ route, navigation, options, back })
                )}
            </NavigationProvider>
        );

    return <AdwToolbarView top={topBar}>{descriptor.render()}</AdwToolbarView>;
};

const StackPage = ({ descriptor, previous, navigation, onHidden }: StackPageProps): ReactNode => {
    const { route, options } = descriptor;
    const pageRef = useRef<Adw.NavigationPage | null>(null);

    const emit = (type: TransitionEvent, isClosing: boolean): void => {
        navigation.emit({ type, data: { closing: isClosing }, target: route.key });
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
    const { state, navigation, descriptors, describe, popOnEscape, offset = 0 } = props;
    const viewRef = useRef<Adw.NavigationView | null>(null);
    const { pages, release } = useStackPages(state, descriptors, describe, offset);
    const options = useLatestRef<OptionsByKey>(Object.fromEntries(pages.map((page) => [page.route.key, page.options])));
    const [syncRequest, requestSync] = useReducer((count: number) => count + 1, 0);
    const onPopped = usePoppedHandler(viewRef, navigation, offset, requestSync);
    useStackSync(viewRef, state, options, offset, syncRequest);

    return (
        <AdwNavigationView ref={viewRef} popOnEscape={popOnEscape ?? true} onPopped={onPopped}>
            {pages.map((descriptor) => (
                <StackPage
                    key={descriptor.route.key}
                    descriptor={descriptor}
                    previous={previousDescriptor(state, descriptors, descriptor.route.key, offset)}
                    navigation={navigation}
                    onHidden={release}
                />
            ))}
        </AdwNavigationView>
    );
};

export { StackView };
