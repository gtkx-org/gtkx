import type * as Gio from "@gtkx/gi/gio";
import type { NavigationAction, NavigationState } from "@gtkx/navigation";
import { StatefulAction } from "@gtkx/components";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBin,
    AdwBreakpoint,
    AdwHeaderBar,
    AdwStatusPage,
    AdwTabButton,
    AdwToolbarView,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkButton, GtkCallbackAction, GtkEntry, GtkShortcut, GtkShortcutController } from "@gtkx/jsx/gtk";
import {
    CommonActions,
    createNavigationContainerRef,
    createTabViewNavigator,
    NavigationContainer,
    TabViewActions,
    type TabViewNavigationState,
    type TabViewScreenProps,
    useNavigationState,
    usePreventRemove,
} from "@gtkx/navigation";
import { flushSync, useApplication, useSignal } from "@gtkx/react";
import { type ReactNode, type Ref, useState, useSyncExternalStore } from "react";

type TabData = {
    title: string;
    iconName: string;
    showIcon: boolean;
    color: number;
    loading: boolean;
    attention: boolean;
    indicator: boolean;
    muted: boolean;
};

type TabParams = { Tab: TabData };
type TabState = TabViewNavigationState<TabParams>;
type DemoWindowEntry = { key: string; view: Adw.TabView; populate: boolean };
type ShortcutProps = { trigger: string; onActivate: () => void };
type TabRoute = TabState["routes"][number];

type MenuTab = {
    route: TabRoute;
    position: number;
    isPinned: boolean;
    canMove: boolean;
    canCloseBefore: boolean;
    canCloseAfter: boolean;
};

type DemoTabs = ReturnType<typeof useDemoTabs>;
type TabActionsProps = { view: Adw.TabView; tabs: DemoTabs };
type HeaderButtonsProps = { view: Adw.TabView; narrow: boolean; onOpen: () => void };
type DemoTabContainerProps = { entry: DemoWindowEntry; tabs: DemoTabs; children: ReactNode };

type TabNavigatorProps = {
    entry: DemoWindowEntry;
    tabs: DemoTabs;
    narrow: boolean;
    open: boolean;
    onOpenChange: (open: boolean) => void;
};

const Tabs = createTabViewNavigator<TabParams>();
const narrowCondition = Adw.BreakpointCondition.parse("max-width: 600px");
const extraDropTarget = { actions: Gdk.DragAction.COPY, types: [GObject.typeFromName("gchararray")] };
let windows: DemoWindowEntry[] = [];
let nextWindow = 1;
let nextTab = 1;
const listeners = new Set<() => void>();

const escapeMarkup = (text: string) => GLib.markupEscapeText(text, -1);

const notifyWindows = () => {
    for (const listener of listeners) {
        listener();
    }
};

const openWindow = (view: Adw.TabView, populate: boolean): Adw.TabView => {
    windows = [...windows, { key: `window-${nextWindow++}`, view, populate }];
    notifyWindows();

    return view;
};

const closeWindow = (key: string) => {
    windows = windows.filter((entry) => entry.key !== key);
    notifyWindows();
};

const subscribeWindows = (listener: () => void) => {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

const getWindows = () => windows;

const randomIcon = (view: Adw.TabView): string => {
    const names = Gtk.IconTheme.getForDisplay(view.getDisplay()).getIconNames();

    return names[Math.floor(Math.random() * names.length)] ?? "text-x-generic-symbolic";
};

const newTabData = (view: Adw.TabView): TabData => ({
    title: `Tab ${nextTab++}`,
    iconName: randomIcon(view),
    showIcon: true,
    color: Math.floor(Math.random() * 8) + 1,
    loading: false,
    attention: false,
    indicator: false,
    muted: false,
});

const isTabState = (state: NavigationState | undefined): state is TabState => state?.type === "tabview";

const TabContent = ({ route, navigation }: TabViewScreenProps<TabParams, "Tab">) => {
    const pinned = useNavigationState((state) => isTabState(state) && state.pinnedKeys.includes(route.key));
    usePreventRemove(pinned, () => undefined);

    return (
        <AdwBin cssClasses={["tab-page", `tab-page-color-${route.params.color}`]}>
            <GtkEntry
                halign={Gtk.Align.CENTER}
                valign={Gtk.Align.CENTER}
                text={route.params.title}
                accessibleLabel="Tab title"
                onChanged={(entry) => navigation.setParams({ title: entry.getText() })}
            />
        </AdwBin>
    );
};

const Shortcut = ({ trigger, onActivate }: ShortcutProps) => (
    <GtkShortcut
        trigger={Gtk.ShortcutTrigger.parseString(trigger) ?? undefined}
        action={
            <GtkCallbackAction
                callback={() => {
                    onActivate();

                    return true;
                }}
            />
        }
    />
);

const openPopulatedWindow = () => {
    openWindow(new Adw.TabView(), true);
};

const getMenuTab = (state: TabState | undefined, menuKey: string | null): MenuTab | null => {
    if (state === undefined) {
        return null;
    }

    const { routes, pinnedKeys, index } = state;
    const route = routes.find((candidate) => candidate.key === menuKey) ?? routes[index];

    if (route === undefined) {
        return null;
    }

    const position = routes.indexOf(route);
    const previous = routes[position - 1];
    const isPinned = pinnedKeys.includes(route.key);

    return {
        route,
        position,
        isPinned,
        canMove: !isPinned && routes.length > 1,
        canCloseBefore: !isPinned && previous !== undefined && !pinnedKeys.includes(previous.key),
        canCloseAfter: position < routes.length - 1,
    };
};

const closeTab = ({ key }: TabRoute) => TabViewActions.closeTab(key);

const moveToNewWindow = (view: Adw.TabView, position: number) => {
    view.transferPage(view.getNthPage(position), openWindow(new Adw.TabView(), false), 0);
};

const useDemoTabs = (view: Adw.TabView) => {
    const [container] = useState(createNavigationContainerRef<TabParams>);
    const [state, setState] = useState<TabState | undefined>(undefined);
    const [menuKey, setMenuKey] = useState<string | null>(null);
    const menuTab = getMenuTab(state, menuKey);

    const dispatch = (action: NavigationAction) => {
        if (container.isReady()) {
            container.dispatch(action);
        }
    };

    const dispatchToMenuTab = (getAction: (route: TabRoute) => NavigationAction) => {
        if (menuTab) {
            dispatch(getAction(menuTab.route));
        }
    };

    const createTab = () => dispatch(TabViewActions.openTab("Tab", newTabData(view)));

    const readState = () => {
        const root = container.getRootState();
        setState(isTabState(root) ? root : undefined);
    };

    return { container, menuTab, setMenuKey, dispatch, dispatchToMenuTab, createTab, readState };
};

const useThumbnailRefresh = (view: Adw.TabView) => {
    const [style] = useState(() => Adw.StyleManager.getDefault());
    useSignal(style, "notify::dark", () => view.invalidateThumbnails());
    useSignal(style, "notify::high-contrast", () => view.invalidateThumbnails());
};

const TabPlacementActions = ({ view, tabs }: TabActionsProps) => {
    const { menuTab, dispatchToMenuTab } = tabs;
    const isPinned = menuTab?.isPinned ?? false;

    return (
        <>
            <GSimpleAction
                name="move-to-new-window"
                enabled={menuTab?.canMove ?? false}
                onActivate={() => {
                    if (menuTab) {
                        moveToNewWindow(view, menuTab.position);
                    }
                }}
            />
            <GSimpleAction
                name="duplicate"
                onActivate={() =>
                    dispatchToMenuTab(({ key, params }) =>
                        TabViewActions.openTab("Tab", { ...params }, { parent: key }),
                    )
                }
            />
            <GSimpleAction
                name="pin"
                enabled={!isPinned}
                onActivate={() => dispatchToMenuTab(({ key }) => TabViewActions.pinTab(key, true))}
            />
            <GSimpleAction
                name="unpin"
                enabled={isPinned}
                onActivate={() => dispatchToMenuTab(({ key }) => TabViewActions.pinTab(key, false))}
            />
        </>
    );
};

const TabCloseActions = ({ tabs }: { tabs: DemoTabs }) => {
    const { menuTab, dispatchToMenuTab } = tabs;
    const canCloseBefore = menuTab?.canCloseBefore ?? false;
    const canCloseAfter = menuTab?.canCloseAfter ?? false;

    return (
        <>
            <GSimpleAction name="close" enabled={!menuTab?.isPinned} onActivate={() => dispatchToMenuTab(closeTab)} />
            <GSimpleAction
                name="close-other"
                enabled={canCloseBefore || canCloseAfter}
                onActivate={() => dispatchToMenuTab(({ key }) => TabViewActions.closeOtherTabs(key))}
            />
            <GSimpleAction
                name="close-before"
                enabled={canCloseBefore}
                onActivate={() => dispatchToMenuTab(({ key }) => TabViewActions.closeTabsBefore(key))}
            />
            <GSimpleAction
                name="close-after"
                enabled={canCloseAfter}
                onActivate={() => dispatchToMenuTab(({ key }) => TabViewActions.closeTabsAfter(key))}
            />
        </>
    );
};

const TabAppearanceActions = ({ view, tabs }: TabActionsProps) => {
    const params = tabs.menuTab?.route.params;

    const update = (patch: Partial<TabData>) =>
        tabs.dispatchToMenuTab(({ key }) => ({ ...CommonActions.setParams(patch), source: key }));

    return (
        <>
            <GSimpleAction
                name="refresh-icon"
                enabled={params?.showIcon ?? false}
                onActivate={() => update({ iconName: randomIcon(view) })}
            />
            <StatefulAction
                name="icon"
                state={params?.showIcon ?? false}
                onStateChange={(showIcon) => update({ showIcon })}
            />
            <StatefulAction
                name="loading"
                state={params?.loading ?? false}
                onStateChange={(loading) => update({ loading })}
            />
            <StatefulAction
                name="needs-attention"
                state={params?.attention ?? false}
                onStateChange={(attention) => update({ attention })}
            />
            <StatefulAction
                name="indicator"
                state={params?.indicator ?? false}
                onStateChange={(indicator) => update({ indicator })}
            />
        </>
    );
};

const DemoActionGroups = ({ view, tabs }: TabActionsProps) => (
    <>
        <GSimpleActionGroup
            prefix="win"
            actions={
                <>
                    <GSimpleAction name="window-new" onActivate={openPopulatedWindow} />
                    <GSimpleAction name="tab-new" onActivate={tabs.createTab} />
                </>
            }
        />
        <GSimpleActionGroup
            prefix="tab"
            actions={
                <>
                    <TabPlacementActions view={view} tabs={tabs} />
                    <TabCloseActions tabs={tabs} />
                    <TabAppearanceActions view={view} tabs={tabs} />
                </>
            }
        />
    </>
);

const DemoShortcuts = ({ tabs, onOverviewToggle }: { tabs: DemoTabs; onOverviewToggle: () => void }) => (
    <GtkShortcutController
        scope={Gtk.ShortcutScope.MANAGED}
        shortcuts={
            <>
                <Shortcut trigger="<Control>n" onActivate={openPopulatedWindow} />
                <Shortcut trigger="<Control>t" onActivate={tabs.createTab} />
                <Shortcut trigger="<Control>w" onActivate={() => tabs.dispatchToMenuTab(closeTab)} />
                <Shortcut trigger="<Control><Shift>o" onActivate={onOverviewToggle} />
            </>
        }
    />
);

const TabMenu = ({ ref, isPinned }: { ref: Ref<Gio.Menu>; isPinned: boolean }) => (
    <GMenu
        ref={ref}
        items={[
            {
                section: [
                    { label: "_Move to New Window", action: "tab.move-to-new-window" },
                    { label: "D_uplicate", action: "tab.duplicate" },
                ],
            },
            {
                section: [
                    {
                        label: isPinned ? "Unp_in Tab" : "P_in Tab",
                        action: isPinned ? "tab.unpin" : "tab.pin",
                    },
                ],
            },
            {
                section: [
                    { label: "Icon", action: "tab.icon" },
                    { label: "R_efresh Icon", action: "tab.refresh-icon" },
                ],
            },
            {
                section: [
                    { label: "Loa_ding", action: "tab.loading" },
                    { label: "Needs _Attention", action: "tab.needs-attention" },
                    { label: "Indicator", action: "tab.indicator" },
                ],
            },
            {
                section: [
                    { label: "Close _Other Tabs", action: "tab.close-other" },
                    { label: "Close Tabs to the _Left", action: "tab.close-before" },
                    { label: "Close Tabs to the _Right", action: "tab.close-after" },
                ],
            },
            { section: [{ label: "_Close", action: "tab.close" }] },
        ]}
    />
);

const NewWindowButton = () => (
    <GtkButton
        actionName="win.window-new"
        iconName="window-new-symbolic"
        tooltipText="New Window"
        accessibleLabel="New Window"
    />
);

const HeaderButtons = ({ view, narrow, onOpen }: HeaderButtonsProps) => (
    <>
        <AdwTabButton visible={narrow} view={view} onClicked={onOpen} />
        <GtkButton
            visible={!narrow}
            iconName="view-grid-symbolic"
            tooltipText="View Open Tabs"
            accessibleLabel="View Open Tabs"
            onClicked={onOpen}
        />
        <GtkButton
            visible={!narrow}
            actionName="win.tab-new"
            iconName="adw-tab-new-symbolic"
            tooltipText="New Tab"
            accessibleLabel="New Tab"
        />
    </>
);

const getIndicatorOptions = ({ indicator, muted }: TabData) => {
    if (!indicator) {
        return { indicatorIcon: null, indicatorTooltip: "" };
    }

    return muted
        ? { indicatorIcon: "tab-audio-muted-symbolic", indicatorTooltip: "Unmute Tab" }
        : { indicatorIcon: "tab-audio-playing-symbolic", indicatorTooltip: "Mute Tab" };
};

const getTabOptions = (params: TabData) => ({
    title: params.title,
    tooltip: `Elaborate tooltip for <b>${escapeMarkup(params.title)}</b>`,
    icon: params.showIcon ? params.iconName : null,
    loading: params.loading,
    needsAttention: params.attention,
    ...getIndicatorOptions(params),
    indicatorActivatable: true,
    thumbnailXalign: 0.5,
    thumbnailYalign: 0.5,
});

const TabNavigator = ({ entry, tabs, narrow, open, onOpenChange }: TabNavigatorProps) => {
    const { key, view } = entry;
    const [initialTab] = useState(() => newTabData(view));

    const renameTab = (route: { key: string }, title: string | null) => {
        if (title === null) {
            return false;
        }

        tabs.dispatch({ ...CommonActions.setParams({ title }), source: route.key });

        return true;
    };

    const changeOverview = (value: boolean) => {
        onOpenChange(value);

        if (!value && view.getNPages() === 0) {
            closeWindow(key);
        }
    };

    return (
        <Tabs.Navigator
            view={view}
            tabBarVisible={!narrow}
            extraDropTarget={extraDropTarget}
            onExtraDragDrop={(route, value) => renameTab(route, value.getString())}
            onCreateWindow={() => openWindow(new Adw.TabView(), false)}
            onSetupMenu={(route) => tabs.setMenuKey(route?.key ?? null)}
            renderMenu={(ref) => <TabMenu ref={ref} isPinned={tabs.menuTab?.isPinned ?? false} />}
            overview={{
                open,
                onOpenChange: changeOverview,
                enableNewTab: true,
                onCreateTab: () => ({ name: "Tab", params: newTabData(view) }),
            }}
            screenOptions={({ route }) => ({
                ...getTabOptions(route.params),
                headerStart: <NewWindowButton />,
                headerEnd: <HeaderButtons view={view} narrow={narrow} onOpen={() => onOpenChange(true)} />,
            })}
            screenListeners={({ route, navigation }) => ({
                indicatorActivated: () => navigation.setParams({ muted: !route.params.muted }),
            })}
        >
            <Tabs.Screen name="Tab" component={TabContent} initialParams={initialTab} />
        </Tabs.Navigator>
    );
};

const DemoTabContainer = ({ entry, tabs, children }: DemoTabContainerProps) => (
    <NavigationContainer
        ref={tabs.container}
        onReady={() => {
            tabs.readState();

            if (entry.populate) {
                tabs.createTab();
                tabs.createTab();
            }
        }}
        onStateChange={tabs.readState}
        onUnhandledAction={(unhandled) => {
            if (unhandled.type === "CLOSE_TAB") {
                closeWindow(entry.key);
            }
        }}
    >
        {children}
    </NavigationContainer>
);

const DemoWindow = ({ entry }: { entry: DemoWindowEntry }) => {
    const { key, view } = entry;
    const application = useApplication();
    const tabs = useDemoTabs(view);
    const [narrow, setNarrow] = useState(false);
    const [open, setOpen] = useState(false);
    useThumbnailRefresh(view);

    return (
        <AdwWindow
            application={application}
            title="Tab View Demo"
            defaultWidth={800}
            defaultHeight={600}
            onCloseRequest={() => {
                closeWindow(key);

                return true;
            }}
            breakpoints={
                <AdwBreakpoint
                    condition={narrowCondition}
                    onApply={() => flushSync(() => setNarrow(true))}
                    onUnapply={() => flushSync(() => setNarrow(false))}
                />
            }
            actionGroups={<DemoActionGroups view={view} tabs={tabs} />}
            controllers={<DemoShortcuts tabs={tabs} onOverviewToggle={() => setOpen((value) => !value)} />}
        >
            <DemoTabContainer entry={entry} tabs={tabs}>
                <TabNavigator entry={entry} tabs={tabs} narrow={narrow} open={open} onOpenChange={setOpen} />
            </DemoTabContainer>
        </AdwWindow>
    );
};

const TabDemoWindows = () => {
    const entries = useSyncExternalStore(subscribeWindows, getWindows, getWindows);

    return (
        <>
            {entries.map((entry) => (
                <DemoWindow key={entry.key} entry={entry} />
            ))}
        </>
    );
};

const TabViewPage = () => (
    <AdwToolbarView top={<AdwHeaderBar showTitle={false} />}>
        <AdwStatusPage
            title="Tab View"
            description="A modern tabbed browsing widget"
            iconName="widget-tab-view-symbolic"
        >
            <GtkButton
                label="Run the Demo"
                halign={Gtk.Align.CENTER}
                onClicked={() => {
                    openWindow(new Adw.TabView(), true);
                }}
            />
        </AdwStatusPage>
    </AdwToolbarView>
);

export { TabDemoWindows, TabViewPage };
