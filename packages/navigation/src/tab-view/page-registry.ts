import type * as Gtk from "@gtkx/gi/gtk";
import type { ParamListBase } from "@react-navigation/core";
import type { Context, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import type { ExistingTab } from "./tab-view-router.js";
import type { TabViewNavigationOptions, TabViewNavigationState } from "./types.js";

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
    /** Values of the contexts around the holder, for a screen that another navigator keeps mounted. */
    contexts?: ReadonlyMap<Context<unknown>, unknown>;
    /** Emits the focus event that the screen missed while it listened to the navigator it came from. */
    emitFocus: () => void;
};

/** The place in a navigator's React tree that keeps a screen mounted, through which another navigator renders it. */
type TabOutlet = {
    contexts: readonly Context<unknown>[];
    show: (scene: TabScene) => void;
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
    /** Navigator whose React tree keeps the screen mounted. */
    home: PageStore;
    outlet: TabOutlet | undefined;
};

/** The pages of one navigator by route key, notifying React when the set changes. */
type PageStore = {
    get: (key: string) => PageRecord | undefined;
    set: (record: PageRecord) => void;
    delete: (key: string) => void;
    keys: () => string[];
    /** Pages whose screens the navigator keeps mounted, including those that moved to another navigator. */
    getScreens: () => PageRecord[];
    addScreen: (record: PageRecord) => void;
    deleteScreen: (record: PageRecord) => void;
    refresh: () => void;
    subscribe: (listener: () => void) => () => void;
    getVersion: () => number;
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

const setHome = (record: PageRecord, home: PageStore): void => {
    record.home.deleteScreen(record);
    record.home = home;
    home.addScreen(record);
};

/** Makes the tab belong to the navigator of `store`, which keeps its screen mounted if the one that did is gone. */
const holdPage = (store: PageStore, record: PageRecord): void => {
    record.leaving.add(record.holder);
    record.leaving.delete(store);
    record.holder = store;
    store.set(record);

    if (record.home.dropLeftTabs === undefined) {
        setHome(record, store);
    } else {
        record.home.addScreen(record);
    }
};

/** Sets the place that keeps the screen of the tab mounted, for the other navigators it moves to. */
const setOutlet = (record: PageRecord, outlet: TabOutlet): void => {
    record.outlet = outlet;
};

/** Marks the navigator as mounted until the function `keepScreens` returns runs. */
const setDropLeftTabs = (store: PageStore, dropLeftTabs: () => void): void => {
    store.dropLeftTabs = dropLeftTabs;
};

/**
 * Keeps the screens of the navigator's tabs mounted while it is. The returned function unmounts those that another
 * navigator keeps, and leaves the screens it keeps for other navigators to them.
 */
const keepScreens = (store: PageStore): (() => void) => {
    const findMovedIn = (): PageRecord[] =>
        store.keys().flatMap((key) => {
            const record = store.get(key);

            return record !== undefined && record.holder === store && record.home !== store ? [record] : [];
        });

    for (const record of findMovedIn()) {
        record.home.addScreen(record);
    }

    return () => {
        store.dropLeftTabs = undefined;

        for (const record of findMovedIn()) {
            record.home.deleteScreen(record);
        }

        for (const record of store.getScreens()) {
            if (record.holder !== store) {
                setHome(record, record.holder);
            }
        }
    };
};

/** Whether the tab of a route moved to another navigator, which no longer needs this one to render its screen. */
const hasLeft = (store: PageStore, key: string): boolean => {
    const record = store.get(key);

    return record !== undefined && record.holder !== store && !record.leaving.has(store);
};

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

const readExistingTabs = (view: Adw.TabView): ExistingTab[] => {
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

const createPageStore = (): PageStore => {
    const byKey = new Map<string, PageRecord>();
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
        get: (key) => byKey.get(key),
        set: (record) => {
            byKey.set(record.route.key, record);
            notify();
        },
        delete: (key) => {
            if (byKey.delete(key)) {
                notify();
            }
        },
        keys: () => [...byKey.keys()],
        getScreens: () => [...screens],
        addScreen: (record) => {
            if (!screens.has(record)) {
                screens.add(record);
                notify();
            }
        },
        deleteScreen: (record) => {
            if (screens.delete(record)) {
                notify();
            }
        },
        refresh: notify,
        subscribe: (listener) => {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        getVersion: () => version,
        lastFocus: undefined,
        dropLeftTabs: undefined,
    };
};

export {
    type AppliedOptions,
    createPageStore,
    findOwner,
    hasLeft,
    holdPage,
    keepScreens,
    type PageRecord,
    type PageStore,
    readExistingTabs,
    recordFor,
    registerPage,
    setDropLeftTabs,
    setOutlet,
    type TabOutlet,
    type TabScene,
};
