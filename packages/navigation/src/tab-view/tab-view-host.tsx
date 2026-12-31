import type { NavigationHelpers, ParamListBase, RouteProp } from "@react-navigation/core";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import { AdwBin, AdwTabBar, AdwTabOverview, AdwToolbarView } from "@gtkx/jsx/adw";
import { createPortal, rootElement, useProperty, useSignal } from "@gtkx/react";
import { takeTabPageOrigin, withAppHandlerName } from "@gtkx/react/internal";
import { NavigationProvider } from "@react-navigation/core";
import { createContext, useContext, useEffectEvent, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { AppliedOptions, PageRecord, PageStore } from "./page-registry.js";
import type {
    TabViewDescriptor,
    TabViewDescriptorMap,
    TabViewEmittedEventMap,
    TabViewIcon,
    TabViewNavigationConfig,
    TabViewNavigationOptions,
    TabViewNavigationState,
} from "./types.js";
import { HeaderBar } from "../shared/header-bar.js";
import { getFocusedRoute, requireDescriptor } from "../shared/routes.js";
import {
    discardPage,
    findKey,
    findOwner,
    getHome,
    hasLeft,
    holdPage,
    recordFor,
    registerPage,
    setDropLeftTabs,
} from "./page-registry.js";
import { createScreenHost } from "./screen-host.js";
import { createRouteKey, focusedKey, hasRoute, TabViewActions } from "./tab-view-router.js";
import { type NavigatorScene, TabScreens, useKeptScreens } from "./tab-view-screens.js";

type State = TabViewNavigationState<ParamListBase>;
type Route = State["routes"][number];

type TabViewHostProps = TabViewNavigationConfig & {
    view: Adw.TabView;
    store: PageStore;
    state: State;
    navigation: NavigationHelpers<ParamListBase, TabViewEmittedEventMap>;
    descriptors: TabViewDescriptorMap;
    replaceLastTab: boolean;
};

type TabOverviewProps = TabViewHostProps & {
    children: ReactNode;
};

/** The native view of the surrounding tab view navigator and access to its pages. */
type TabViewHandle = {
    /** The `Adw.TabView` the navigator renders into. */
    view: Adw.TabView;
    /** Returns the native page of a route, or `null` when it is not in this view. */
    getPage: (key: string) => Adw.TabPage | null;
    /**
     * Moves a route's page into another view, appending to its pinned or unpinned group by default. The page goes
     * back if that view has no navigator with a screen for the route.
     *
     * The route keeps its params and its key, unless a tab there has that key: it then gets a new one. Its screen stays
     * mounted, reads the contexts around the new navigator and presents its dialogs over the new window. No
     * `usePreventRemove` or `beforeRemove` listener runs. Moving the last tab out ends in an unhandled `CLOSE_TAB`, or
     * in a new tab when `replaceLastTab` is set, as closing it does. In `onUnhandledAction`, `getNPages()` of the view
     * is 0 after a move and 1 after a close.
     */
    transferTab: (key: string, target: Adw.TabView, position?: number) => void;
};

type PageSync = (page: Adw.TabPage, previous: AppliedOptions, next: AppliedOptions) => void;

type PagePlacement = {
    position: number;
    pinned: boolean;
    parent?: PageRecord;
};

type PresentPage = {
    route: Route;
    record: PageRecord;
};

const TabViewContext = createContext<TabViewHandle | null>(null);

/** Returns the surrounding tab view navigator's native view and page access. */
const useTabView = (): TabViewHandle => {
    const handle = useContext(TabViewContext);

    if (handle === null) {
        throw new Error("useTabView must be called inside a tab view navigator.");
    }

    return handle;
};

const toIcon = (icon: TabViewIcon | null | undefined): Gio.Icon | null =>
    typeof icon === "string" ? Gio.ThemedIcon.new(icon) : (icon ?? null);

const sync =
    <K extends keyof AppliedOptions>(key: K, set: (page: Adw.TabPage, value: AppliedOptions[K]) => void): PageSync =>
    (page, previous, next) => {
        if (previous[key] !== next[key]) {
            set(page, next[key]);
        }
    };

const pageSyncs: PageSync[] = [
    sync("title", (page, title) => page.setTitle(title ?? "")),
    sync("icon", (page, icon) => page.setIcon(toIcon(icon))),
    sync("tooltip", (page, tooltip) => page.setTooltip(tooltip ?? "")),
    sync("keyword", (page, keyword) => page.setKeyword(keyword ?? "")),
    sync("loading", (page, isLoading) => page.setLoading(isLoading ?? false)),
    sync("needsAttention", (page, isAttentionNeeded) => page.setNeedsAttention(isAttentionNeeded ?? false)),
    sync("indicatorIcon", (page, icon) => page.setIndicatorIcon(toIcon(icon))),
    sync("indicatorActivatable", (page, isActivatable) => page.setIndicatorActivatable(isActivatable ?? false)),
    sync("indicatorTooltip", (page, value) => page.setIndicatorTooltip(value ?? "")),
    sync("liveThumbnail", (page, isLive) => page.setLiveThumbnail(isLive ?? false)),
    sync("thumbnailXalign", (page, value) => page.setThumbnailXalign(value ?? 0)),
    sync("thumbnailYalign", (page, value) => page.setThumbnailYalign(value ?? 0)),
];

const applyPageOptions = (record: PageRecord, options: TabViewNavigationOptions): void => {
    const next: AppliedOptions = { ...options, title: options.title ?? record.route.name };

    for (const apply of pageSyncs) {
        apply(record.page, record.applied, next);
    }

    record.applied = next;
};

const createPage = (view: Adw.TabView, store: PageStore, route: Route, placement: PagePlacement): PageRecord => {
    const host = createScreenHost();
    const pinnedCount = view.getNPinnedPages();

    const page = placement.pinned
        ? view.insertPinned(host, Math.min(placement.position, pinnedCount))
        : placement.parent !== undefined && findOwner(placement.parent.page) === view
          ? view.addPage(host, placement.parent.page)
          : view.insert(host, Math.min(Math.max(placement.position, pinnedCount), view.getNPages()));

    const record: PageRecord = {
        route,
        page,
        host,
        applied: {},
        holder: store,
        leaving: new Set(),
        home: getHome(store),
        screenKey: createRouteKey(route.name),
        contexts: undefined,
        scene: undefined,
        show: undefined,
    };

    registerPage(record);
    store.set(record);
    record.home.addScreen(record);

    return record;
};

const presentRecord = (view: Adw.TabView, store: PageStore, key: string | undefined): PageRecord | undefined => {
    const record = key === undefined ? undefined : store.get(key);

    return record !== undefined && findOwner(record.page) === view ? record : undefined;
};

const positionInGroup = (view: Adw.TabView, page: Adw.TabPage, position: number): number =>
    page.getPinned()
        ? Math.min(position, view.getNPinnedPages())
        : Math.min(Math.max(position, view.getNPinnedPages()), view.getNPages());

const returnToOrigin = (view: Adw.TabView, page: Adw.TabPage): void => {
    const origin = takeTabPageOrigin(page);

    if (origin !== undefined) {
        view.transferPage(page, origin.view, positionInGroup(origin.view, page, origin.position));
    }
};

const adoptPages = (view: Adw.TabView, store: PageStore, state: State): void => {
    const pages = Array.from({ length: view.getNPages() }, (_, position) => view.getNthPage(position));

    for (const page of pages) {
        const record = recordFor(page);

        if (record === undefined) {
            returnToOrigin(view, page);
        } else if (!hasRoute(state, record.route.key)) {
            if (record.holder.dropLeftTabs === undefined) {
                discardPage(view, page);
            }
        } else if (store.get(record.route.key) === undefined) {
            holdPage(store, record);
        }
    }
};

const isInForeignView = (view: Adw.TabView, store: PageStore, record: PageRecord): boolean =>
    record.holder === store && record.host.getRoot() !== null && findOwner(record.page) !== view;

const dropPages = (view: Adw.TabView, store: PageStore, state: State): void => {
    const dropped = store.keys().filter((key) => !hasRoute(state, key));

    for (const key of dropped) {
        const record = store.get(key);
        store.delete(key);

        if (record === undefined || record.holder !== store) {
            continue;
        }

        record.home.deleteScreen(record);

        if (findOwner(record.page) === view) {
            view.closePage(record.page);
        }
    }
};

const takeBackPages = (view: Adw.TabView, store: PageStore, state: State): void => {
    state.routes.forEach((route, position) => {
        const record = store.get(route.key);

        if (record !== undefined && isInForeignView(view, store, record)) {
            findOwner(record.page)?.transferPage(record.page, view, positionInGroup(view, record.page, position));
        }
    });
};

const createPages = (view: Adw.TabView, store: PageStore, state: State): void => {
    state.routes.forEach((route, position) => {
        if (store.get(route.key) === undefined) {
            const parentKey = state.parents[route.key];

            createPage(view, store, route, {
                position,
                pinned: state.pinnedKeys.includes(route.key),
                parent: parentKey === undefined ? undefined : store.get(parentKey),
            });
        }
    });
};

const arrangePages = (view: Adw.TabView, state: State, present: readonly PresentPage[]): void => {
    for (const { route, record } of present) {
        const isPinned = state.pinnedKeys.includes(route.key);

        if (record.page.getPinned() !== isPinned) {
            view.setPagePinned(record.page, isPinned);
        }
    }

    present.forEach(({ record }, position) => {
        if (view.getPagePosition(record.page) !== position) {
            view.reorderPage(record.page, position);
        }
    });
};

const selectFocusedPage = (view: Adw.TabView, store: PageStore, state: State): void => {
    const focus = focusedKey(state);
    const focused = presentRecord(view, store, focus);

    if (focus !== store.lastFocus) {
        store.lastFocus = focus;

        if (focused !== undefined && view.getSelectedPage() !== focused.page) {
            view.setSelectedPage(focused.page);
        }
    }
};

const applyOptions = (store: PageStore, state: State, descriptors: TabViewDescriptorMap): void => {
    for (const { key } of state.routes) {
        const record = store.get(key);

        if (record?.holder === store) {
            applyPageOptions(record, descriptors[key]?.options ?? {});
        }
    }
};

const syncPages = (view: Adw.TabView, store: PageStore, state: State): void => {
    adoptPages(view, store, state);
    dropPages(view, store, state);
    takeBackPages(view, store, state);
    createPages(view, store, state);

    const present = state.routes.flatMap((route): PresentPage[] => {
        const record = presentRecord(view, store, route.key);

        return record === undefined ? [] : [{ route, record }];
    });

    arrangePages(view, state, present);

    for (const { route, record } of present) {
        record.route = route;
    }
};

const createHandle = (view: Adw.TabView, store: PageStore): TabViewHandle => ({
    view,
    getPage: (key) => presentRecord(view, store, key)?.page ?? null,
    transferTab: (key, target, position) => {
        const record = presentRecord(view, store, key);

        if (record === undefined) {
            throw new Error(`Route "${key}" has no page in this tab view.`);
        }

        const isPinned = record.page.getPinned();
        const minimum = isPinned ? 0 : target.getNPinnedPages();
        const maximum = isPinned ? target.getNPinnedPages() : target.getNPages();
        const index = position ?? maximum;

        if (!Number.isInteger(index) || index < minimum || index > maximum) {
            throw new RangeError("The position is outside the tab's pinned or unpinned group.");
        }

        view.transferPage(record.page, target, index);
    },
});

const routeFor = (descriptors: TabViewDescriptorMap, page: Adw.TabPage): RouteProp<ParamListBase> | undefined => {
    const key = recordFor(page)?.route.key;

    return key === undefined ? undefined : descriptors[key]?.route;
};

const createTab = ({ view, store, navigation, overview }: TabViewHostProps): Adw.TabPage | undefined => {
    const target = overview?.onCreateTab?.();

    if (target === undefined) {
        return undefined;
    }

    const route: Route = { key: createRouteKey(target.name), name: target.name, params: target.params };
    const record = createPage(view, store, route, { position: view.getNPages(), pinned: false });
    navigation.dispatch({ type: "OPEN_TAB", payload: { ...route, position: view.getPagePosition(record.page) } });

    if (!hasRoute(navigation.getState(), route.key)) {
        store.delete(route.key);
        record.home.deleteScreen(record);
        view.closePage(record.page);

        return undefined;
    }

    return record.page;
};

const getDropProps = (props: TabViewHostProps) => {
    const { descriptors, extraDropTarget, extraDragPreload, onExtraDragValue, onExtraDragDrop } = props;

    return {
        extraDropTarget: extraDropTarget ?? null,
        extraDragPreload,
        onExtraDragValue:
            onExtraDragValue === undefined
                ? undefined
                : (page: Adw.TabPage, value: Parameters<Adw.TabBarSignals["extra-drag-value"]>[1]): Gdk.DragAction => {
                      const route = routeFor(descriptors, page);

                      return route === undefined ? Gdk.DragAction.NONE : onExtraDragValue(route, value);
                  },
        onExtraDragDrop: (page: Adw.TabPage, value: Parameters<Adw.TabBarSignals["extra-drag-drop"]>[1]): boolean => {
            const route = routeFor(descriptors, page);

            return route === undefined ? false : (onExtraDragDrop?.(route, value) ?? false);
        },
    };
};

const getScenes = (props: TabViewHostProps): ReadonlyMap<PageRecord, NavigatorScene> => {
    const { store, state, navigation, descriptors } = props;
    const focused = getFocusedRoute(state);

    return new Map(
        state.routes.flatMap(({ key }): [PageRecord, NavigatorScene][] => {
            const record = store.get(key);

            return record === undefined || hasLeft(store, key)
                ? []
                : [
                      [
                          record,
                          {
                              holder: store,
                              navigation,
                              descriptor: requireDescriptor(descriptors, key),
                              isFocused: key === focused.key,
                          },
                      ],
                  ];
        }),
    );
};

const renderHeader = ({ route, navigation, options }: TabViewDescriptor): ReactNode =>
    options.headerShown === false ? null : (
        <NavigationProvider route={route} navigation={navigation}>
            {options.header === undefined ? (
                <HeaderBar options={options} />
            ) : (
                options.header({ route, navigation, options })
            )}
        </NavigationProvider>
    );

const useViewParent = (view: Adw.TabView, placeholder: Adw.Bin | null): void => {
    useLayoutEffect(() => {
        if (placeholder === null) {
            return;
        }

        placeholder.setChild(view);

        return () => {
            if (placeholder.getChild() === view) {
                placeholder.setChild(null);
            }
        };
    }, [placeholder, view]);
};

const useViewProperties = ({ view, shortcuts, defaultIcon }: TabViewHostProps, menu: Gio.MenuModel | null): void => {
    useLayoutEffect(() => {
        view.setMenuModel(menu);
    }, [view, menu]);

    useLayoutEffect(() => {
        if (shortcuts !== undefined) {
            view.setShortcuts(shortcuts);
        }
    }, [view, shortcuts]);

    useLayoutEffect(() => {
        const icon = toIcon(defaultIcon);

        if (icon !== null) {
            view.setDefaultIcon(icon);
        }
    }, [view, defaultIcon]);
};

const useLeftTabs = ({ store, navigation, replaceLastTab }: TabViewHostProps): void => {
    useLayoutEffect(() => {
        setDropLeftTabs(store, () => {
            const current = navigation.getState();
            const isEmpty = current.routes.every(({ key }) => hasLeft(store, key));

            navigation.dispatch(
                isEmpty && !replaceLastTab ? TabViewActions.closeTab(focusedKey(current)) : { type: "DROP_LEFT_TABS" },
            );
        });
    });
};

const usePageSync = ({ view, store, state, descriptors, navigation }: TabViewHostProps, version: number): void => {
    const applyNewOptions = useEffectEvent(() => {
        applyOptions(store, state, descriptors);
    });

    useLayoutEffect(() => {
        syncPages(view, store, state);
        applyNewOptions();
        selectFocusedPage(view, store, state);
        const leftCount = state.routes.filter(({ key }) => hasLeft(store, key)).length;

        if (leftCount > 0 && leftCount < state.routes.length) {
            navigation.dispatch({ type: "DROP_LEFT_TABS" });
        }
    }, [view, store, state, navigation, version]);

    useLayoutEffect(() => {
        applyNewOptions();
    }, [descriptors]);
};

const useSelectedPage = (
    { view, store, navigation }: TabViewHostProps,
    selectedPage: Adw.TabPage | null | undefined,
): void => {
    useLayoutEffect(() => {
        const selected = view.getSelectedPage();
        const key = selected === null ? undefined : recordFor(selected)?.route.key;
        const current = navigation.getState();

        if (key === undefined || !hasRoute(current, key) || focusedKey(current) === key) {
            return;
        }

        const previous = presentRecord(view, store, focusedKey(current));

        if (previous !== undefined) {
            const event = navigation.emit({ type: "tabPress", target: key, canPreventDefault: true });

            if (event.defaultPrevented) {
                view.setSelectedPage(previous.page);

                return;
            }
        }

        navigation.dispatch(TabViewActions.selectTab(key));
    }, [selectedPage, navigation, view, store]);
};

const useClosedPages = ({ view, navigation }: TabViewHostProps): void => {
    useSignal(view, "close-page", (page) => {
        const key = recordFor(page)?.route.key;

        if (key === undefined || !hasRoute(navigation.getState(), key)) {
            view.closePageFinish(page, true);

            return true;
        }

        navigation.dispatch(TabViewActions.closeTab(key));
        view.closePageFinish(page, !hasRoute(navigation.getState(), key));

        return true;
    });
};

const useMovedPages = ({ view, store, state, navigation }: TabViewHostProps): void => {
    useSignal(view, "page-attached", (page, position) => {
        const record = recordFor(page);

        if (record === undefined) {
            store.refresh();

            return;
        }

        if (!state.routeNames.includes(record.route.name)) {
            return;
        }

        const { key, name } = record.route;
        const isTaken = hasRoute(navigation.getState(), key) && !hasLeft(store, key);
        const route = { ...record.route, key: findKey(store, record) ?? (isTaken ? createRouteKey(name) : key) };
        navigation.dispatch({ type: "OPEN_TAB", payload: { ...route, position, pinned: page.getPinned() } });
        record.route = route;
        holdPage(store, record);
        navigation.dispatch(TabViewActions.reorderTab(route.key, position));
    });

    useSignal(view, "page-detached", (page) => {
        const key = recordFor(page)?.route.key;
        const current = navigation.getState();

        if (key === undefined || !hasRoute(current, key)) {
            const focusedPage = presentRecord(view, store, focusedKey(current))?.page;

            if (focusedPage !== undefined) {
                view.setSelectedPage(focusedPage);
            }
        } else if (!view.getIsTransferringPage()) {
            navigation.dispatch(TabViewActions.closeTab(key));
        }
    });

    useSignal(view, "page-reordered", (page, position) => {
        const key = recordFor(page)?.route.key;

        if (key !== undefined && hasRoute(navigation.getState(), key)) {
            navigation.dispatch(TabViewActions.reorderTab(key, position));
        }
    });
};

const useTabEvents = (props: TabViewHostProps): void => {
    const { view, navigation, descriptors, onSetupMenu, onCreateWindow } = props;

    useSignal(view, "indicator-activated", (page) => {
        const key = recordFor(page)?.route.key;

        if (key !== undefined && hasRoute(navigation.getState(), key)) {
            navigation.emit({ type: "indicatorActivated", target: key });
        }
    });

    useSignal(view, "setup-menu", (page) => {
        onSetupMenu?.(page === null ? null : (routeFor(descriptors, page) ?? null));
    });

    useSignal(view, "create-window", () => onCreateWindow?.() ?? undefined);
};

const TabBar = (props: TabViewHostProps): ReactNode => {
    const { view, tabBarVisible, tabBarAutohide, tabBarExpand, tabBarInverted } = props;

    return (
        <AdwTabBar
            view={view}
            visible={tabBarVisible ?? true}
            autohide={tabBarAutohide ?? true}
            expandTabs={tabBarExpand ?? true}
            inverted={tabBarInverted ?? false}
            {...getDropProps(props)}
        />
    );
};

const TabOverview = ({ children, ...props }: TabOverviewProps): ReactNode => {
    const { view, overview } = props;

    return overview === undefined ? (
        children
    ) : (
        <AdwTabOverview
            view={view}
            open={overview.open}
            enableNewTab={overview.enableNewTab === true && overview.onCreateTab !== undefined}
            enableSearch={overview.enableSearch ?? true}
            onCreateTab={() => createTab(props)}
            {...getDropProps(props)}
            onNotifyOpen={withAppHandlerName("onOpenChange", (isOpen) => overview.onOpenChange?.(isOpen ?? false))}
        >
            {children}
        </AdwTabOverview>
    );
};

const TabViewHost = (props: TabViewHostProps): ReactNode => {
    const { view, store, state, descriptors, menuModel, renderMenu } = props;
    const [placeholder, setPlaceholder] = useState<Adw.Bin | null>(null);
    const [renderedMenu, setRenderedMenu] = useState<Gio.MenuModel | null>(null);
    const selectedPage = useProperty(view, "selectedPage");
    const descriptor = requireDescriptor(descriptors, getFocusedRoute(state).key);
    const version = useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);

    if (menuModel != null && renderMenu !== undefined) {
        throw new Error("Pass the tab view navigator either menuModel or renderMenu, not both.");
    }

    const [handle] = useState(() => createHandle(view, store));
    useViewParent(view, placeholder);
    useViewProperties(props, renderMenu === undefined ? (menuModel ?? null) : renderedMenu);
    useLeftTabs(props);
    useKeptScreens(store);
    usePageSync(props, version);
    useSelectedPage(props, selectedPage);
    useClosedPages(props);
    useMovedPages(props);
    useTabEvents(props);
    const scenes = getScenes(props);

    return (
        <TabViewContext.Provider value={handle}>
            <TabOverview {...props}>
                <AdwToolbarView
                    topBarStyle={props.topBarStyle}
                    extendContentToTopEdge={props.extendContentToTopEdge}
                    revealTopBars={props.revealTopBars}
                    top={
                        <>
                            {renderHeader(descriptor)}
                            <TabBar {...props} />
                        </>
                    }
                >
                    <AdwBin ref={setPlaceholder} />
                </AdwToolbarView>
            </TabOverview>
            {renderMenu === undefined ? null : createPortal(renderMenu(setRenderedMenu), rootElement)}
            <TabScreens store={store} scenes={scenes} />
        </TabViewContext.Provider>
    );
};

export { type TabViewHandle, TabViewHost, useTabView };
