import type { NavigationState } from "@react-navigation/core";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import {
    createTabViewNavigator,
    NavigationContainer,
    type TabViewScreenProps,
    usePreventRemove,
} from "@gtkx/navigation";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
    clickButton,
    type DocumentParams,
    DocumentsApp,
    focusedTitle,
    pageTitles,
    routeTitle,
    getTabView,
} from "./helpers/tab-view-fixtures.js";
import { getAncestor } from "./helpers/widget-ancestors.js";

type MixedParams = DocumentParams & { Settings: undefined };

const Mixed = createTabViewNavigator<MixedParams>();

const GuardedDocument = ({ route }: TabViewScreenProps<DocumentParams, "Document">): ReactNode => {
    usePreventRemove(true, () => undefined);

    return <GtkLabel>{`${route.params.title} content`}</GtkLabel>;
};

const ReopeningDocument = ({ route, navigation }: TabViewScreenProps<DocumentParams, "Document">): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <GtkLabel>{`${route.params.title} content`}</GtkLabel>
        <GtkButton
            label={`Reopen from ${route.params.title}`}
            onClicked={() => {
                navigation.openTab("Document", { title: "Notes" }, { key: "notes", position: 0, pinned: true });
            }}
        />
    </GtkBox>
);

const Settings = (): ReactNode => <GtkLabel label="Settings content" />;

describe("tab view navigator behavior", () => {
    it("opens a pinned tab under the key it is given, once", async () => {
        const states: (NavigationState | undefined)[] = [];
        await render(<DocumentsApp screen={ReopeningDocument} onStateChange={(state) => states.push(state)} />);
        await clickButton("Reopen from First");
        await screen.findByText("Notes content");
        const view = getTabView("Notes content");
        expect(pageTitles(view)).toEqual(["Notes", "First"]);
        expect(view.getNthPage(0).getPinned()).toBe(true);
        expect(states.at(-1)?.routes[0]?.key).toBe("notes");
        await clickButton("Reopen from Notes");
        expect(pageTitles(view)).toEqual(["Notes", "First"]);
    });

    it("passes the tab whose menu opens with the params of its screen", async () => {
        const opened: (string | undefined)[] = [];
        const menu = new Gio.Menu();
        menu.append("Close", "win.close");

        await render(
            <NavigationContainer>
                <Mixed.Navigator
                    tabBarAutohide={false}
                    menuModel={menu}
                    screenOptions={{ headerShown: false }}
                    onSetupMenu={(route) => opened.push(route?.name === "Document" ? route.params.title : route?.name)}
                    onExtraDragDrop={(route) => route.name === "Document" && route.params.title === "Draft"}
                >
                    <Mixed.Screen name="Document" component={ReopeningDocument} initialParams={{ title: "Draft" }} />
                    <Mixed.Screen name="Settings" component={Settings} />
                </Mixed.Navigator>
            </NavigationContainer>,
        );

        const tab = await screen.findByRole(Gtk.AccessibleRole.TAB);
        await act(() => tab.grabFocus());
        await userEvent.keyboard("{Shift>}{F10}{/Shift}");
        expect(opened[0]).toBe("Draft");
    });

    it("keeps a tab whose screen prevents removal", async () => {
        await render(<DocumentsApp screen={GuardedDocument} />);
        await screen.findByText("First content");
        const view = getTabView("First content");

        await act(() => {
            view.closePage(view.getNthPage(0));
        });

        expect(pageTitles(view)).toEqual(["First"]);
        expect(screen.getByText("First content")).toBeRooted();
    });

    it("styles its bars and slides them over the page", async () => {
        const app = (navigator?: ComponentProps<typeof DocumentsApp>["navigator"]): ReactElement => (
            <DocumentsApp options={{ headerShown: true }} navigator={navigator} />
        );

        const bar = { topBarStyle: Adw.ToolbarStyle.RAISED, extendContentToTopEdge: true };
        const { rerender } = await render(app({ ...bar, revealTopBars: false }));
        await screen.findByText("First content");
        const view = getTabView("First content");
        const bars = getAncestor(view, Adw.ToolbarView);
        expect(bars.getTopBarStyle()).toBe(Adw.ToolbarStyle.RAISED);
        expect(bars.getTopBarHeight()).toBe(0);
        await rerender(app({ ...bar, revealTopBars: true }));

        await waitFor(() => {
            expect(bars.getTopBarHeight()).toBeGreaterThan(0);
        });

        expect(view.getHeight()).toBe(bars.getHeight());
        await rerender(app());
        expect(bars.getTopBarStyle()).toBe(Adw.ToolbarStyle.FLAT);

        await waitFor(() => {
            expect(view.getHeight()).toBe(bars.getHeight() - bars.getTopBarHeight());
        });
    });

    it("mounts unfocused tabs when they are first selected", async () => {
        await render(<DocumentsApp />);
        await screen.findByText("First content");
        const view = getTabView("First content");
        await clickButton("Open background sibling of First");
        const host = view.getNthPage(1).getChild();
        expect(host instanceof Adw.Bin ? host.getChild() : undefined).toBeNull();

        await act(() => {
            view.setSelectedPage(view.getNthPage(1));
        });

        await screen.findByText("First background content");
    });

    it("mounts unfocused tabs immediately when lazy is off", async () => {
        await render(<DocumentsApp prefix="Eager" options={{ lazy: false }} />);
        await screen.findByText("Eager content");
        await clickButton("Open background sibling of Eager");
        const host = getTabView("Eager content").getNthPage(1).getChild();
        expect(host instanceof Adw.Bin ? host.getChild() : undefined).not.toBeNull();
    });

    it("applies screen options to the native page", async () => {
        await render(
            <DocumentsApp
                options={{
                    icon: "folder-symbolic",
                    loading: true,
                    needsAttention: true,
                    tooltip: "A tooltip",
                    keyword: "docs",
                    indicatorIcon: Gio.ThemedIcon.new("audio-volume-high-symbolic"),
                    indicatorActivatable: true,
                }}
            />,
        );

        await screen.findByText("First content");
        const page = getTabView("First content").getNthPage(0);
        const icon = page.getIcon();
        expect(icon instanceof Gio.ThemedIcon ? icon.getNames() : []).toContain("folder-symbolic");
        expect(page.getLoading()).toBe(true);
        expect(page.getNeedsAttention()).toBe(true);
        expect(page.getTooltip()).toBe("A tooltip");
        expect(page.getKeyword()).toBe("docs");
        expect(page.getIndicatorActivatable()).toBe(true);
        expect(page.getIndicatorIcon()).not.toBeNull();
    });

    it("reorders tabs through actions and native reordering", async () => {
        const states: (NavigationState | undefined)[] = [];
        await render(<DocumentsApp onStateChange={(state) => states.push(state)} />);
        await screen.findByText("First content");
        const view = getTabView("First content");
        await clickButton("Open sibling of First");
        await screen.findByText("First sibling content");
        await clickButton("Move First sibling first");
        expect(pageTitles(view)).toEqual(["First sibling", "First"]);

        await act(() => {
            view.reorderPage(view.getNthPage(1), 0);
        });

        expect(pageTitles(view)).toEqual(["First", "First sibling"]);
        expect(states.at(-1)?.routes.map(routeTitle)).toEqual(["First", "First sibling"]);
    });

    it("reverts a native selection that a tabPress listener prevents", async () => {
        const states: (NavigationState | undefined)[] = [];

        await render(
            <DocumentsApp
                navigator={{
                    screenListeners: { tabPress: (event: { preventDefault: () => void }) => event.preventDefault() },
                }}
                onStateChange={(state) => states.push(state)}
            />,
        );

        await screen.findByText("First content");
        const view = getTabView("First content");
        await clickButton("Open sibling of First");
        await screen.findByText("First sibling content");

        await act(() => {
            view.setSelectedPage(view.getNthPage(0));
        });

        expect(view.getSelectedPage()?.getTitle()).toBe("First sibling");
        expect(focusedTitle(states.at(-1))).toBe("First sibling");
    });

    it("navigates to an open screen by selecting its last tab and updating its params", async () => {
        const states: (NavigationState | undefined)[] = [];
        await render(<DocumentsApp onStateChange={(state) => states.push(state)} />);
        await screen.findByText("First content");
        const view = getTabView("First content");
        await clickButton("Open sibling of First");
        await screen.findByText("First sibling content");

        await act(() => {
            view.setSelectedPage(view.getNthPage(0));
        });

        await clickButton("Navigate from First");
        await screen.findByText("Navigated content");
        expect(pageTitles(view)).toEqual(["First", "Navigated"]);
        expect(states.at(-1)?.routes.map(routeTitle)).toEqual(["First", "Navigated"]);
        expect(focusedTitle(states.at(-1))).toBe("Navigated");
        expect(states.at(-1)?.routes[1]?.params).toEqual({ title: "Navigated", kind: "note" });
    });

    it("identifies tabs by their id when navigating and opening", async () => {
        const states: (NavigationState | undefined)[] = [];

        await render(
            <DocumentsApp getId={({ params }) => params.title} onStateChange={(state) => states.push(state)} />,
        );

        await screen.findByText("First content");
        const view = getTabView("First content");
        await clickButton("Open sibling of First");
        await screen.findByText("First sibling content");

        await act(() => {
            view.setSelectedPage(view.getNthPage(0));
        });

        await clickButton("Open sibling of First");
        expect(pageTitles(view)).toEqual(["First", "First sibling"]);
        expect(focusedTitle(states.at(-1))).toBe("First sibling");

        await act(() => {
            view.setSelectedPage(view.getNthPage(0));
        });

        await clickButton("Navigate from First");
        await screen.findByText("Navigated content");
        expect(pageTitles(view)).toEqual(["First", "First sibling", "Navigated"]);

        await act(() => {
            view.setSelectedPage(view.getNthPage(0));
        });

        await clickButton("Navigate from First");
        expect(pageTitles(view)).toEqual(["First", "First sibling", "Navigated"]);
        expect(focusedTitle(states.at(-1))).toBe("Navigated");
    });

    it("closes the other unpinned tabs", async () => {
        await render(<DocumentsApp />);
        await screen.findByText("First content");
        const view = getTabView("First content");
        await clickButton("Open sibling of First");
        await screen.findByText("First sibling content");
        await clickButton("Pin First sibling");
        await clickButton("Open sibling of First sibling");
        await screen.findByText("First sibling sibling content");
        await clickButton("Close others of First sibling sibling");
        expect(pageTitles(view)).toEqual(["First sibling", "First sibling sibling"]);
    });

    it("adopts the page a created window receives before its navigator mounts", async () => {
        const Windows = (): ReactNode => {
            const [views, setViews] = useState<Adw.TabView[]>([]);

            return (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <DocumentsApp
                        prefix="Main"
                        navigator={{
                            onCreateWindow: () => {
                                const view = new Adw.TabView();
                                setViews((current) => [...current, view]);

                                return view;
                            },
                        }}
                    />
                    {views.map((view, index) => (
                        <DocumentsApp key={index} prefix="Unused" navigator={{ view }} />
                    ))}
                </GtkBox>
            );
        };

        await render(<Windows />);
        await screen.findByText("Main content");
        const main = getTabView("Main content");
        await clickButton("Open sibling of Main");
        await screen.findByText("Main sibling content");
        let target: Adw.TabView | null = null;

        await act(() => {
            target = main.emit("create-window") ?? null;

            if (target !== null) {
                main.transferPage(main.getNthPage(1), target, 0);
            }
        });

        await screen.findByText("Main sibling content");
        expect(target).not.toBeNull();
        expect(pageTitles(main)).toEqual(["Main"]);
        expect(target === null ? [] : pageTitles(target)).toEqual(["Main sibling"]);
        expect(getAncestor(screen.getByText("Main sibling content"), Adw.TabView)).toBe(target);
    });
});
