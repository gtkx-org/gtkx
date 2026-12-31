import type { ParamListBase, RouteProp, StackNavigationState } from "@react-navigation/core";
import type { ReactElement, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBreakpoint,
    AdwBreakpointBin,
    AdwHeaderBar,
    AdwNavigationPage,
    AdwNavigationSplitView,
    AdwToolbarView,
} from "@gtkx/jsx/adw";
import { useAfterLayout } from "@gtkx/react";
import { CommonActions, StackActions } from "@react-navigation/core";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import type {
    SplitViewDescriptor,
    SplitViewDescriptorMap,
    SplitViewNavigationConfig,
    SplitViewNavigationHelpers,
} from "./types.js";
import { EscapeGuard } from "../shared/escape-guard.js";
import { requireDescriptor } from "../shared/routes.js";
import { StackPageContent } from "../stack/stack-page-content.js";
import { StackView } from "../stack/stack-view.js";
import { isContentKept } from "./kept-content.js";
import { SplitViewCollapsedContext } from "./split-view-collapsed.js";

type SplitViewProps = SplitViewNavigationConfig & {
    view: Adw.NavigationSplitView | null;
    onView: (view: Adw.NavigationSplitView | null) => void;
    isCollapsed: boolean;
    state: StackNavigationState<ParamListBase>;
    navigation: SplitViewNavigationHelpers;
    descriptors: SplitViewDescriptorMap;
    describe: (route: RouteProp<ParamListBase>, isPlaceholder: boolean) => SplitViewDescriptor;
};

const PACK_TYPES = { start: Gtk.PackType.START, end: Gtk.PackType.END } as const;
const CONTENT_TITLE = "Content";

const hasContent = (state: { routes: readonly unknown[] }): boolean => state.routes.length > 1;
const isContentFocused = (state: { index: number }): boolean => state.index > 0;

const contentTitle = (state: StackNavigationState<ParamListBase>, descriptors: SplitViewDescriptorMap): string => {
    const route = state.routes.slice(1).at(-1);

    if (route === undefined) {
        return state.routeNames[1] ?? CONTENT_TITLE;
    }

    return descriptors[route.key]?.options.title ?? route.name;
};

const popContent = (navigation: SplitViewNavigationHelpers): void => {
    const state = navigation.getState();
    navigation.dispatch({ ...StackActions.pop(state.routes.length - 1), target: state.key });
};

const focusPane = (navigation: SplitViewNavigationHelpers, isContent: boolean): void => {
    const state = navigation.getState();
    const index = isContent ? state.routes.length - 1 : 0;
    navigation.dispatch({ ...CommonActions.reset({ ...state, index }), target: state.key });
};

const collapsedValue = (): GObject.Value => {
    const value = new GObject.Value();
    value.init(GObject.TYPE_BOOLEAN);
    value.setBoolean(true);

    return value;
};

const useCollapseBreakpoint = (
    view: Adw.NavigationSplitView | null,
    collapseCondition: string | undefined,
): ReactElement | null => {
    const [breakpoint, setBreakpoint] = useState<Adw.Breakpoint | null>(null);

    const condition = useMemo(
        () => (collapseCondition === undefined ? null : Adw.BreakpointCondition.parse(collapseCondition)),
        [collapseCondition],
    );

    useLayoutEffect(() => {
        if (breakpoint === null || view === null) {
            return;
        }

        breakpoint.addSetter(view, "collapsed", collapsedValue());
    }, [view, breakpoint]);

    return condition === null ? null : <AdwBreakpoint ref={setBreakpoint} condition={condition} />;
};

const settleShowContent = (view: Adw.NavigationSplitView | null, isShown: boolean, isSettled: boolean): void => {
    if (isSettled !== isShown && view !== null) {
        view.setShowContent(isSettled);
    }
};

const useContentSync = (
    view: Adw.NavigationSplitView | null,
    navigation: SplitViewNavigationHelpers,
): ((isShown: boolean | null) => void) =>
    useCallback(
        (isShown: boolean | null) => {
            const state = navigation.getState();

            if (isShown === null || isShown === isContentFocused(state)) {
                return;
            }

            if (hasContent(state) && isContentKept(view?.getCollapsed() === true)) {
                focusPane(navigation, isShown);
            } else if (isShown) {
                navigation.goBack();
            } else {
                popContent(navigation);
            }

            settleShowContent(view, isShown, isContentFocused(navigation.getState()));
        },
        [view, navigation],
    );

const useWidenedFocus = ({ view, state, navigation, isCollapsed }: SplitViewProps): void => {
    const isUnfocused = !isCollapsed && hasContent(state) && !isContentFocused(state);

    useAfterLayout(isUnfocused ? view : null, (laidOut) => {
        if (!laidOut.getCollapsed()) {
            focusPane(navigation, true);
        }
    });
};

const SidebarPage = ({ descriptor, canPop }: { descriptor: SplitViewDescriptor; canPop: boolean }): ReactNode => (
    <AdwNavigationPage title={descriptor.options.title ?? descriptor.route.name} canPop={canPop}>
        <StackPageContent descriptor={descriptor} />
    </AdwNavigationPage>
);

const SplitView = (props: SplitViewProps): ReactNode => {
    const { view, isCollapsed, state, navigation, descriptors, describe, contentPlaceholder, collapseCondition } =
        props;

    const { sidebarPosition = "start", minSidebarWidth, maxSidebarWidth } = props;
    const onShowContentChanged = useContentSync(view, navigation);
    const collapseBreakpoint = useCollapseBreakpoint(view, collapseCondition);
    const sidebar = requireDescriptor(descriptors, state.routes[0]?.key ?? "");
    const canPopSidebar = sidebarPosition === "start" || hasContent(state) || navigation.canGoBack();
    const isAlwaysCollapsed = collapseCondition === undefined ? (props.collapsed ?? false) : undefined;
    useWidenedFocus(props);

    return (
        <SplitViewCollapsedContext value={isCollapsed}>
            <AdwBreakpointBin widthRequest={1} heightRequest={1} breakpoints={collapseBreakpoint}>
                <AdwNavigationSplitView
                    ref={props.onView}
                    collapsed={isAlwaysCollapsed}
                    showContent={isContentFocused(state)}
                    sidebarPosition={PACK_TYPES[sidebarPosition]}
                    minSidebarWidth={minSidebarWidth}
                    maxSidebarWidth={maxSidebarWidth}
                    sidebarWidthFraction={props.sidebarWidthFraction}
                    onNotifyShowContent={onShowContentChanged}
                    sidebar={<SidebarPage descriptor={sidebar} canPop={canPopSidebar} />}
                >
                    <AdwNavigationPage
                        title={contentTitle(state, descriptors)}
                        controllers={isCollapsed && props.popOnEscape === false ? <EscapeGuard /> : null}
                    >
                        {hasContent(state) ? (
                            <StackView
                                offset={1}
                                popOnEscape={props.popOnEscape}
                                state={state}
                                navigation={navigation}
                                descriptors={descriptors}
                                describe={describe}
                            />
                        ) : (
                            <AdwToolbarView top={<AdwHeaderBar showTitle={false} />}>
                                {contentPlaceholder}
                            </AdwToolbarView>
                        )}
                    </AdwNavigationPage>
                </AdwNavigationSplitView>
            </AdwBreakpointBin>
        </SplitViewCollapsedContext>
    );
};

export { SplitView };
