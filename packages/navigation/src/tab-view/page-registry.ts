import type * as Gtk from "@gtkx/gi/gtk";
import type { ParamListBase } from "@react-navigation/core";
import type { Context, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import type { TabViewNavigationOptions, TabViewNavigationState } from "./types.js";
import { createRouteKey, type ExistingTab } from "./tab-view-router.js";

type Route = TabViewNavigationState<ParamListBase>["routes"][number];

/** Page property values last written from a route's options. */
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

/** The screen of a tab as the navigator that holds the tab renders it. */
type TabScene = {
    holder: PageStore;
    content: ReactNode;
    /** Values of the contexts around the holder. */
    contexts: ReadonlyMap<Context<unknown>, unknown>;
    /** Emits the focus event that the screen missed while it listened to the navigator it came from. */
    emitFocus: () => void;
};

/** A native page of a tab view navigator, with the host its content renders into. */
type PageRecord = {
    route: Route;
    page: Adw.TabPage;
    host: Adw.Bin;
    applied: AppliedOptions;
    /** Navigator the tab belongs to, which is the last one that had a screen for it where it was dropped. */
    holder: PageStore;
    /** Navigators the tab moved out of that still render its screen. */
    leaving: Set<PageStore>;
    /** Navigator or owner whose React tree keeps the screen mounted. */
    home: ScreenStore;
    /** Key of the screen in its home, which can keep tabs of several navigators with the same route key. */
    screenKey: string;
    /** Contexts the mounted screen is wrapped in, which stay the same so that it stays mounted. */
    contexts: readonly Context<unknown>[] | undefined;
    /** The scene last passed to the home by a navigator that is not the home itself. */
    scene: TabScene | undefined;
    /** Renders a scene in the home. */
    show: ((scene: TabScene) => void) | undefined;
};

/** The pages whose screens a navigator or an owner keeps mounted, notifying React when the set changes. */
type ScreenStore = {
    getScreens: () => PageRecord[];
    addScreen: (record: PageRecord) => void;
    deleteScreen: (record: PageRecord) => void;
    /** Whether the navigator or the owner is mounted, and no `Activity` hides it. */
    isMounted: () => boolean;
    refresh: () => void;
    subscribe: (listener: () => void) => () => void;
    getVersion: () => number;
};

/**
 * The pages of one navigator by route key, notifying React when the set changes. Its screens include those of tabs that
 * moved to another navigator.
 */
type PageStore = ScreenStore & {
    get: (key: string) => PageRecord | undefined;
    set: (record: PageRecord) => void;
    delete: (key: string) => void;
    keys: () => string[];
    /** The owner above the navigator, which keeps the screens of its tabs mounted in its place. */
    owner: ScreenStore | null;
    /** Key of the route whose page was selected by the last sync, so native selection changes are not undone. */
    lastFocus: string | undefined;
    /** Drops the routes of the tabs that left, or asks to close the last one. Set while the navigator is mounted. */
    dropLeftTabs: (() => void) | undefined;
};

const records = new WeakMap<Adw.TabPage, PageRecord>();

const recordFor = (page: Adw.TabPage): PageRecord | undefined => records.get(page);

const registerPage = (record: PageRecord): void => {
    records.set(record.page, record);
};

/** Returns what keeps the screens of the navigator's new tabs mounted. */
const getHome = (store: PageStore): ScreenStore => store.owner ?? store;

/** Has the home of the navigator that holds the tab keep its screen mounted, which mounts the screen again. */
const resetHome = (record: PageRecord): void => {
    record.home.deleteScreen(record);
    record.home = getHome(record.holder);
    record.home.addScreen(record);
    record.holder.refresh();
};

/** Makes the tab belong to the navigator of `store`, whose home keeps its screen mounted if the one that did is gone. */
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

/** Sets how the home of the tab renders the scenes that navigators pass to it. */
const setOutlet = (record: PageRecord, show: (scene: TabScene) => void): void => {
    record.show = show;

    if (record.scene !== undefined) {
        show(record.scene);
    }
};

/** Passes the scene of the tab to its home, unless the navigator that holds the tab is the home. */
const showScene = (record: PageRecord, scene: TabScene): void => {
    record.contexts ??= [...scene.contexts.keys()];

    if (record.home !== scene.holder) {
        record.scene = scene;
        record.show?.(scene);
    }
};

/** Marks the navigator as mounted until the function `keepScreens` returns runs. */
const setDropLeftTabs = (store: PageStore, dropLeftTabs: () => void): void => {
    store.dropLeftTabs = dropLeftTabs;
};

/** Leaves the screens that an unmounted navigator or owner keeps for other navigators to them. */
const releaseScreens = (store: ScreenStore): void => {
    for (const record of store.getScreens()) {
        if (getHome(record.holder) !== store) {
            resetHome(record);
        }
    }
};

/** Finds the tabs of the navigator whose screens an owner or another navigator keeps mounted. */
const findKeptElsewhere = (store: PageStore): PageRecord[] =>
    store.keys().flatMap((key) => {
        const record = store.get(key);

        return record !== undefined && record.holder === store && record.home !== store ? [record] : [];
    });

const refreshHomes = (store: PageStore): void => {
    for (const record of findKeptElsewhere(store)) {
        record.home.refresh();
    }
};

/**
 * Shows the screens of the navigator's tabs that an owner or another navigator keeps mounted. The returned function
 * hides them, and leaves the screens the navigator keeps for other navigators to them.
 */
const keepScreens = (store: PageStore): (() => void) => {
    refreshHomes(store);

    return () => {
        store.dropLeftTabs = undefined;
        refreshHomes(store);
        releaseScreens(store);
    };
};

/** Unmounts the screens of a removed navigator's tabs that an owner or another navigator keeps mounted. */
const dropScreens = (store: PageStore): void => {
    for (const record of findKeptElsewhere(store)) {
        record.home.deleteScreen(record);
    }
};

/** Whether the tab of a route moved to another navigator, which no longer needs this one to render its screen. */
const hasLeft = (store: PageStore, key: string): boolean => {
    const record = store.get(key);

    return record !== undefined && record.holder !== store && !record.leaving.has(store);
};

/** Finds the key of the route under which the navigator already knows a tab. */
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

/** Gives a new route key to each tab of the view whose key an earlier one has, as tabs of several navigators can. */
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

const readExistingTabs = (view: Adw.TabView): ExistingTab[] => {
    separateKeys(view);

    const selected = view.getSelectedPage();
    const tabs: ExistingTab[] = [];

    for (let position = 0; position < view.getNPages(); position += 1) {
        const page = view.getNthPage(position);
        const record = records.get(page);

        if (record === undefined) {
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

const createPageStore = (owner: ScreenStore | null): PageStore => {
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
        owner,
        lastFocus: undefined,
        dropLeftTabs: undefined,
    };
};

export {
    type AppliedOptions,
    createPageStore,
    createScreenStore,
    dropScreens,
    findKey,
    findOwner,
    getHome,
    hasLeft,
    holdPage,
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
