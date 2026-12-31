import type * as Gtk from "@gtkx/gi/gtk";
import type { NavigationHelpers, ParamListBase } from "@react-navigation/core";
import type { Context } from "react";
import * as Adw from "@gtkx/gi/adw";
import type {
    TabViewDescriptor,
    TabViewEmittedEventMap,
    TabViewNavigationOptions,
    TabViewNavigationState,
} from "./types.js";
import { createRouteKey, type ExistingTab, hasRoute } from "./tab-view-router.js";

type Route = TabViewNavigationState<ParamListBase>["routes"][number];

type AppliedOptions = Pick<
    TabViewNavigationOptions,
    | "icon"
    | "indicatorActivatable"
    | "indicatorIcon"
    | "indicatorTooltip"
    | "keyword"
    | "liveThumbnail"
    | "loading"
    | "needsAttention"
    | "thumbnailXalign"
    | "thumbnailYalign"
    | "tooltip"
> & { title?: string };

type TabScene = {
    holder: PageStore;
    navigation: NavigationHelpers<ParamListBase, TabViewEmittedEventMap>;
    descriptor: TabViewDescriptor;
    isFocused: boolean;
    contexts: ReadonlyMap<Context<unknown>, unknown>;
};

type PageRecord = {
    route: Route;
    page: Adw.TabPage;
    host: Adw.Bin;
    applied: AppliedOptions;
    holder: PageStore;
    leaving: Set<PageStore>;
    home: ScreenStore;
    screenKey: string;
    contexts: readonly Context<unknown>[] | undefined;
    scene: TabScene | undefined;
    show: ((scene: TabScene) => void) | undefined;
};

type ScreenStore = {
    getScreens: () => PageRecord[];
    addScreen: (record: PageRecord) => void;
    deleteScreen: (record: PageRecord) => void;
    isMounted: () => boolean;
    refresh: () => void;
    subscribe: (listener: () => void) => () => void;
    getVersion: () => number;
};

type PageStore = ScreenStore & {
    get: (key: string) => PageRecord | undefined;
    set: (record: PageRecord) => void;
    delete: (key: string) => void;
    keys: () => string[];
    view: Adw.TabView;
    owner: ScreenStore | null;
    lastFocus: string | undefined;
    dropLeftTabs: (() => void) | undefined;
};

const records = new WeakMap<Adw.TabPage, PageRecord>();

const recordFor = (page: Adw.TabPage): PageRecord | undefined => records.get(page);

const registerPage = (record: PageRecord): void => {
    records.set(record.page, record);
};

const getHome = (store: PageStore): ScreenStore => store.owner ?? store;

const resetHome = (record: PageRecord): void => {
    record.home.deleteScreen(record);
    record.home = getHome(record.holder);
    record.home.addScreen(record);
    record.holder.refresh();
};

const holdPage = (store: PageStore, record: PageRecord): void => {
    record.leaving.add(record.holder);
    record.leaving.delete(store);
    record.holder = store;
    store.set(record);

    if (record.home.isMounted()) {
        record.home.addScreen(record);
    } else {
        resetHome(record);
    }
};

const finishMove = (record: PageRecord): void => {
    for (const store of record.leaving) {
        record.leaving.delete(store);
        store.refresh();
        store.dropLeftTabs?.();
    }
};

const isOpenElsewhere = ({ holder, home, scene }: PageRecord): boolean =>
    holder !== home && (scene === undefined || hasRoute(scene.navigation.getState(), scene.descriptor.route.key));

const setOutlet = (record: PageRecord, show: (scene: TabScene) => void): void => {
    record.show = show;

    if (record.scene !== undefined) {
        show(record.scene);
    }
};

const showScene = (record: PageRecord, scene: TabScene): void => {
    record.contexts ??= [...scene.contexts.keys()];

    if (record.home !== scene.holder) {
        record.scene = scene;
        record.show?.(scene);
    }
};

const setDropLeftTabs = (store: PageStore, dropLeftTabs: () => void): void => {
    store.dropLeftTabs = dropLeftTabs;
};

const releaseScreens = (store: ScreenStore): void => {
    for (const record of store.getScreens()) {
        if (getHome(record.holder) !== store) {
            resetHome(record);
        }
    }
};

const getHeldRecords = (store: PageStore): PageRecord[] =>
    store.keys().flatMap((key) => {
        const record = store.get(key);

        return record?.holder === store ? [record] : [];
    });

const refreshHomes = (store: PageStore): void => {
    for (const { home } of getHeldRecords(store)) {
        if (home !== store) {
            home.refresh();
        }
    }
};

const keepScreens = (store: PageStore): (() => void) => {
    refreshHomes(store);

    return () => {
        store.dropLeftTabs = undefined;
        refreshHomes(store);
        releaseScreens(store);
    };
};

const hasLeft = (store: PageStore, key: string): boolean => {
    const record = store.get(key);

    return record !== undefined && record.holder !== store && !record.leaving.has(store);
};

const findKey = (store: PageStore, record: PageRecord): string | undefined =>
    store.keys().find((key) => store.get(key) === record);

const findOwner = (page: Adw.TabPage): Adw.TabView | null => {
    let widget: Gtk.Widget | null = page.getChild();

    while (widget !== null) {
        if (widget instanceof Adw.TabView) {
            return widget;
        }

        widget = widget.getParent();
    }

    return null;
};

const discardPage = (view: Adw.TabView, page: Adw.TabPage): void => {
    view.transferPage(page, new Adw.TabView(), 0);
};

const discardTabs = (store: PageStore): void => {
    for (const record of getHeldRecords(store)) {
        record.home.deleteScreen(record);
        finishMove(record);

        if (findOwner(record.page) === store.view) {
            discardPage(store.view, record.page);
        }
    }
};

const separateKeys = (view: Adw.TabView): void => {
    const keys = new Set<string>();

    for (let position = 0; position < view.getNPages(); position += 1) {
        const record = records.get(view.getNthPage(position));

        if (record !== undefined) {
            if (keys.has(record.route.key)) {
                record.route = { ...record.route, key: createRouteKey(record.route.name) };
            }

            keys.add(record.route.key);
        }
    }
};

const readExistingTabs = (store: PageStore): ExistingTab[] => {
    const { view } = store;
    separateKeys(view);
    const selected = view.getSelectedPage();
    const tabs: ExistingTab[] = [];

    for (let position = 0; position < view.getNPages(); position += 1) {
        const page = view.getNthPage(position);
        const record = records.get(page);

        if (record === undefined || (record.holder !== store && record.holder.view === view)) {
            continue;
        }

        const parent = page.getParent();
        const parentRecord = parent === null ? undefined : records.get(parent);

        tabs.push({
            route: record.route,
            pinned: page.getPinned(),
            parent: parentRecord?.route.key,
            selected: page === selected,
        });
    }

    return tabs;
};

const createScreenStore = (): ScreenStore => {
    const screens = new Set<PageRecord>();
    const listeners = new Set<() => void>();
    let version = 0;

    const notify = (): void => {
        version += 1;

        for (const listener of listeners) {
            listener();
        }
    };

    return {
        getScreens: () => [...screens],
        addScreen: (record) => {
            if (!screens.has(record)) {
                screens.add(record);
                notify();
            }
        },
        deleteScreen: (record) => {
            if (screens.delete(record)) {
                record.contexts = undefined;
                record.scene = undefined;
                notify();
            }
        },
        isMounted: () => listeners.size > 0,
        refresh: notify,
        subscribe: (listener) => {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        getVersion: () => version,
    };
};

const createPageStore = (view: Adw.TabView, owner: ScreenStore | null): PageStore => {
    const byKey = new Map<string, PageRecord>();
    const screens = createScreenStore();

    return {
        ...screens,
        get: (key) => byKey.get(key),
        set: (record) => {
            byKey.set(record.route.key, record);
            screens.refresh();
        },
        delete: (key) => {
            if (byKey.delete(key)) {
                screens.refresh();
            }
        },
        keys: () => [...byKey.keys()],
        view,
        owner,
        lastFocus: undefined,
        dropLeftTabs: undefined,
    };
};

export {
    type AppliedOptions,
    createPageStore,
    createScreenStore,
    discardPage,
    discardTabs,
    findKey,
    findOwner,
    finishMove,
    getHome,
    hasLeft,
    holdPage,
    isOpenElsewhere,
    keepScreens,
    type PageRecord,
    type PageStore,
    readExistingTabs,
    recordFor,
    registerPage,
    releaseScreens,
    type ScreenStore,
    setDropLeftTabs,
    setOutlet,
    showScene,
    type TabScene,
};
