import type { NavigationHelpers, ParamListBase, RouteProp } from "@react-navigation/core";
import type { Context, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import { AdwBin, AdwTabBar, AdwTabOverview, AdwToolbarView } from "@gtkx/jsx/adw";
import { createPortal, rootElement, useProperty, useSignal } from "@gtkx/react";
import { takeTabPageOrigin, withAppHandlerName } from "@gtkx/react/internal";
import { NavigationProvider } from "@react-navigation/core";
import { FiberProvider, useContextMap } from "its-fine";
import {
    createContext,
    use,
    useContext,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import type { AppliedOptions, PageRecord, PageStore, TabScene } from "./page-registry.js";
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
    findOwner,
    hasLeft,
    holdPage,
    keepScreens,
    recordFor,
    registerPage,
    setDropLeftTabs,
    setOutlet,
} from "./page-registry.js";
import { createRouteKey, focusedKey, hasRoute, TabViewActions } from "./tab-view-router.js";
import { useHasLoaded } from "../shared/use-has-loaded.js";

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

type TabContentProps = {
    descriptor: TabViewDescriptor;
    isFocused: boolean;
};

type HeldTabProps = {
    record: PageRecord;
    scene: TabScene;
};

type TabScreenProps = {
    record: PageRecord;
    /** The screen as the navigator that keeps it mounted renders it, while the tab belongs to that navigator. */
    ownScene: TabScene | undefined;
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
     */
    transferTab: (key: string, target: Adw.TabView, position?: number) => void;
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

type PageSync = (page: Adw.TabPage, previous: AppliedOptions, next: AppliedOptions) => void;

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
    sync("loading", (page, loading) => page.setLoading(loading ?? false)),
    sync("needsAttention", (page, value) => page.setNeedsAttention(value ?? false)),
    sync("indicatorIcon", (page, icon) => page.setIndicatorIcon(toIcon(icon))),
    sync("indicatorActivatable", (page, value) => page.setIndicatorActivatable(value ?? false)),
    sync("indicatorTooltip", (page, value) => page.setIndicatorTooltip(value ?? "")),
    sync("liveThumbnail", (page, value) => page.setLiveThumbnail(value ?? false)),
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

type PagePlacement = {
    position: number;
    pinned: boolean;
    parent?: PageRecord;
};

const createPage = (view: Adw.TabView, store: PageStore, route: Route, placement: PagePlacement): PageRecord => {
    const host = new Adw.Bin();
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
        home: store,
        outlet: undefined,
    };

    registerPage(record);
    store.set(record);
    store.addScreen(record);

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

const adoptPages = (view: Adw.TabView, store: PageStore, state: State): void => {
    const pages = Array.from({ length: view.getNPages() }, (_, position) => view.getNthPage(position));

    for (const page of pages) {
        const record = recordFor(page);

        if (record === undefined) {
            const origin = takeTabPageOrigin(page);

            if (origin !== undefined) {
                view.transferPage(page, origin.view, positionInGroup(origin.view, page, origin.position));
            }
        } else if (!hasRoute(state, record.route.key)) {
            if (record.holder.dropLeftTabs === undefined) {
                view.closePage(page);
            }
        } else if (store.get(record.route.key) === undefined) {
            holdPage(store, record);
        }
    }
};

const isInForeignView = (view: Adw.TabView, store: PageStore, record: PageRecord): boolean =>
    record.holder === store && record.host.getRoot() !== null && findOwner(record.page) !== view;

const syncPages = (view: Adw.TabView, store: PageStore, state: State, descriptors: TabViewDescriptorMap): void => {
    adoptPages(view, store, state);

    for (const key of store.keys()) {
        if (!hasRoute(state, key)) {
            const record = store.get(key);
            store.delete(key);

            if (record !== undefined && record.holder === store) {
                record.home.deleteScreen(record);

                if (findOwner(record.page) === view) {
                    view.closePage(record.page);
                }
            }
        }
    }

    state.routes.forEach((route, position) => {
        const record = store.get(route.key);

        if (record !== undefined && isInForeignView(view, store, record)) {
            findOwner(record.page)?.transferPage(record.page, view, positionInGroup(view, record.page, position));
        }
    });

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

    const present = state.routes.flatMap((route) => {
        const record = presentRecord(view, store, route.key);

        return record === undefined ? [] : [{ route, record }];
    });

    for (const { route, record } of present) {
        const pinned = state.pinnedKeys.includes(route.key);

        if (record.page.getPinned() !== pinned) {
            view.setPagePinned(record.page, pinned);
        }
    }

    present.forEach(({ record }, position) => {
        if (view.getPagePosition(record.page) !== position) {
            view.reorderPage(record.page, position);
        }
    });

    for (const { route, record } of present) {
        record.route = route;
        applyPageOptions(record, descriptors[route.key]?.options ?? {});
    }

    const focus = focusedKey(state);
    const focused = presentRecord(view, store, focus);

    if (focus !== store.lastFocus) {
        store.lastFocus = focus;

        if (focused !== undefined && view.getSelectedPage() !== focused.page) {
            view.setSelectedPage(focused.page);
        }
    }
};

const TabContent = ({ descriptor, isFocused }: TabContentProps): ReactNode => {
    const hasLoaded = useHasLoaded(isFocused || descriptor.options.lazy === false);

    return hasLoaded ? descriptor.render() : null;
};

/**
 * Ties a tab to the navigator it belongs to: hands the screen over to the navigator that keeps it mounted, if that is
 * another one, and has the navigators the tab moved out of drop its route once the screen no longer depends on them.
 */
const HeldTab = ({ record, scene }: HeldTabProps): ReactNode => {
    const { holder } = scene;
    const contexts = new Map<Context<unknown>, unknown>();
    const outlet = record.home === holder ? undefined : record.outlet;

    for (const context of outlet?.contexts ?? []) {
        contexts.set(context, use(context));
    }

    useLayoutEffect(() => {
        if (record.holder !== holder) {
            return;
        }

        outlet?.show({ ...scene, contexts });

        for (const store of record.leaving) {
            record.leaving.delete(store);
            store.refresh();
            store.dropLeftTabs?.();
        }
    });

    useSignal(record.host, "notify::root", holder.refresh);

    return null;
};

const TabScreen = ({ record, ownScene }: TabScreenProps): ReactNode => {
    const ownContexts = useContextMap();
    const [contexts] = useState(() => [...ownContexts.keys()]);
    const [movedScene, show] = useState<TabScene | undefined>(undefined);
    const scene = ownScene ?? (record.holder === record.home ? undefined : movedScene);
    const holder = scene?.holder;
    const lastHolder = useRef(holder);

    const handleHolderChange = useEffectEvent(() => {
        if (scene !== undefined && lastHolder.current !== holder) {
            lastHolder.current = holder;
            scene.emitFocus();
        }
    });

    useLayoutEffect(() => {
        setOutlet(record, { contexts, show });
    }, [record, contexts]);

    useEffect(() => {
        handleHolderChange();
    }, [holder]);

    const values: ReadonlyMap<Context<unknown>, unknown> = scene?.contexts ?? ownContexts;

    return contexts.reduce<ReactNode>(
        (children, ScreenContext) => <ScreenContext value={values.get(ScreenContext)}>{children}</ScreenContext>,
        scene?.content,
    );
};

const TabViewHost = (props: TabViewHostProps): ReactNode => {
    const { view, store, state, navigation, descriptors, replaceLastTab } = props;
    const { tabBarVisible, tabBarAutohide, tabBarExpand, tabBarInverted, overview, menuModel, renderMenu } = props;
    const { extraDropTarget, onExtraDragDrop, onCreateWindow, onSetupMenu, shortcuts, defaultIcon } = props;
    const [placeholder, setPlaceholder] = useState<Adw.Bin | null>(null);
    const [renderedMenu, setRenderedMenu] = useState<Gio.MenuModel | null>(null);
    const selectedPage = useProperty(view, "selectedPage");
    const focused = getFocusedRoute(state);
    const descriptor = requireDescriptor(descriptors, focused.key);

    const version = useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);

    if (menuModel != null && renderMenu !== undefined) {
        throw new Error("Pass the tab view navigator either menuModel or renderMenu, not both.");
    }

    const menu = renderMenu === undefined ? (menuModel ?? null) : renderedMenu;

    const routeFor = (page: Adw.TabPage): RouteProp<ParamListBase> | undefined => {
        const key = recordFor(page)?.route.key;

        return key === undefined ? undefined : descriptors[key]?.route;
    };

    const [handle] = useState<TabViewHandle>(() => ({
        view,
        getPage: (key) => presentRecord(view, store, key)?.page ?? null,
        transferTab: (key, target, position) => {
            const record = presentRecord(view, store, key);

            if (record === undefined) {
                throw new Error(`Route "${key}" has no page in this tab view.`);
            }

            const pinned = record.page.getPinned();
            const minimum = pinned ? 0 : target.getNPinnedPages();
            const maximum = pinned ? target.getNPinnedPages() : target.getNPages();
            const index = position ?? maximum;

            if (!Number.isInteger(index) || index < minimum || index > maximum) {
                throw new RangeError("The position is outside the tab's pinned or unpinned group.");
            }

            view.transferPage(record.page, target, index);
        },
    }));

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

    useLayoutEffect(() => {
        setDropLeftTabs(store, () => {
            const current = navigation.getState();
            const isEmpty = current.routes.every(({ key }) => hasLeft(store, key));

            navigation.dispatch(
                isEmpty && !replaceLastTab ? TabViewActions.closeTab(focusedKey(current)) : { type: "DROP_LEFT_TABS" },
            );
        });
    });

    useEffect(() => keepScreens(store), [store]);

    useLayoutEffect(() => {
        syncPages(view, store, state, descriptors);

        const leftCount = state.routes.filter(({ key }) => hasLeft(store, key)).length;

        if (leftCount > 0 && leftCount < state.routes.length) {
            navigation.dispatch({ type: "DROP_LEFT_TABS" });
        }
    }, [view, store, state, descriptors, navigation, version]);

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

    useSignal(view, "page-attached", (page, position) => {
        const record = recordFor(page);

        if (record === undefined) {
            store.refresh();

            return;
        }

        if (!state.routeNames.includes(record.route.name)) {
            return;
        }

        navigation.dispatch({ type: "OPEN_TAB", payload: { ...record.route, position, pinned: page.getPinned() } });
        holdPage(store, record);
        navigation.dispatch(TabViewActions.reorderTab(record.route.key, position));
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

    useSignal(view, "indicator-activated", (page) => {
        const key = recordFor(page)?.route.key;

        if (key !== undefined && hasRoute(navigation.getState(), key)) {
            navigation.emit({ type: "indicatorActivated", target: key });
        }
    });

    useSignal(view, "setup-menu", (page) => {
        onSetupMenu?.(page === null ? null : (routeFor(page) ?? null));
    });

    useSignal(view, "create-window", () => onCreateWindow?.() ?? undefined);

    const createTab = (): Adw.TabPage | undefined => {
        const target = overview?.onCreateTab?.();

        if (target === undefined) {
            return undefined;
        }

        const route: Route = { key: createRouteKey(target.name), name: target.name, params: target.params };
        const record = createPage(view, store, route, { position: view.getNPages(), pinned: false });

        navigation.dispatch({ type: "OPEN_TAB", payload: { ...route, position: view.getPagePosition(record.page) } });

        if (!hasRoute(navigation.getState(), route.key)) {
            store.delete(route.key);
            store.deleteScreen(record);
            view.closePage(record.page);

            return undefined;
        }

        return record.page;
    };

    const drop = (page: Adw.TabPage, value: Parameters<Adw.TabBarSignals["extra-drag-drop"]>[1]): boolean => {
        const route = routeFor(page);

        return route === undefined ? false : (onExtraDragDrop?.(route, value) ?? false);
    };

    const emitFocus = (key: string): void => {
        if (navigation.isFocused() && focusedKey(navigation.getState()) === key) {
            navigation.emit({ type: "focus", target: key });
        }
    };

    const scenes = new Map(
        state.routes.flatMap(({ key }): [PageRecord, TabScene][] => {
            const record = store.get(key);

            return record === undefined || hasLeft(store, key)
                ? []
                : [
                      [
                          record,
                          {
                              holder: store,
                              content: (
                                  <TabContent
                                      descriptor={requireDescriptor(descriptors, key)}
                                      isFocused={key === focused.key}
                                  />
                              ),
                              emitFocus: () => emitFocus(key),
                          },
                      ],
                  ];
        }),
    );

    const header =
        descriptor.options.headerShown === false ? null : (
            <NavigationProvider route={descriptor.route} navigation={descriptor.navigation}>
                {descriptor.options.header === undefined ? (
                    <HeaderBar options={descriptor.options} />
                ) : (
                    descriptor.options.header({
                        route: descriptor.route,
                        navigation: descriptor.navigation,
                        options: descriptor.options,
                    })
                )}
            </NavigationProvider>
        );

    const content = (
        <AdwToolbarView
            top={
                <>
                    {header}
                    <AdwTabBar
                        view={view}
                        visible={tabBarVisible ?? true}
                        autohide={tabBarAutohide ?? true}
                        expandTabs={tabBarExpand ?? true}
                        inverted={tabBarInverted ?? false}
                        extraDropTarget={extraDropTarget ?? null}
                        onExtraDragDrop={drop}
                    />
                </>
            }
        >
            <AdwBin ref={setPlaceholder} />
        </AdwToolbarView>
    );

    return (
        <TabViewContext.Provider value={handle}>
            {overview === undefined ? (
                content
            ) : (
                <AdwTabOverview
                    view={view}
                    open={overview.open}
                    enableNewTab={overview.enableNewTab === true && overview.onCreateTab !== undefined}
                    enableSearch={overview.enableSearch ?? true}
                    extraDropTarget={extraDropTarget ?? null}
                    onCreateTab={createTab}
                    onExtraDragDrop={drop}
                    onNotifyOpen={withAppHandlerName("onOpenChange", (open) => overview.onOpenChange?.(open ?? false))}
                >
                    {content}
                </AdwTabOverview>
            )}
            {renderMenu === undefined ? null : createPortal(renderMenu(setRenderedMenu), rootElement)}
            {[...scenes].map(([record, scene]) => (
                <HeldTab key={record.route.key} record={record} scene={scene} />
            ))}
            {store.getScreens().map((record) =>
                createPortal(
                    <FiberProvider>
                        <TabScreen record={record} ownScene={scenes.get(record)} />
                    </FiberProvider>,
                    record.host,
                    record.route.key,
                ),
            )}
        </TabViewContext.Provider>
    );
};

export { type TabViewHandle, TabViewHost, useTabView };
