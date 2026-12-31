/// <reference types="@gtkx/react/env" />
import type { ComponentProps, ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import {
    createNavigationContainerRef,
    createSplitViewNavigator,
    createStackNavigator,
    createTabNavigator,
    NavigationContainer,
    type SplitViewScreenProps,
    StackActions,
    type StackScreenProps,
    type TabScreenProps,
    useIsFocused,
    usePreventRemove,
} from "@gtkx/navigation";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { createContext, useContext, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../testing/tests/criticals.js";
import { clickButton, expectHidden, expectVisible, pressKeys } from "./helpers/split-view-fixtures.js";

type Params = {
    Boards: { filter: string } | undefined;
    Board: { title: string };
    Archive: undefined;
};

type OuterParams = { Start: undefined; Workspace: undefined };
type TabParams = { Cards: undefined; Notes: undefined };
type NavigatorProps = Partial<Omit<ComponentProps<typeof Split.Navigator>, "children">>;

const Split = createSplitViewNavigator<Params>();
const Outer = createStackNavigator<OuterParams>();
const Tabs = createTabNavigator<TabParams>();
const PreventContext = createContext<() => void>(() => undefined);

const Boards = ({ navigation, route }: SplitViewScreenProps<Params, "Boards">): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <GtkLabel>{`Boards ${route.params?.filter ?? "all"} ${useIsFocused() ? "focused" : "blurred"}`}</GtkLabel>
        <GtkButton
            label="Open work"
            onClicked={() => {
                navigation.navigate("Board", { title: "work" });
            }}
        />
        <GtkButton
            label="Open archive"
            onClicked={() => {
                navigation.navigate("Archive");
            }}
        />
        <GtkButton
            label="Filter"
            onClicked={() => {
                navigation.setParams({ filter: "mine" });
            }}
        />
        <GtkButton
            label="Leave"
            onClicked={() => {
                navigation.goBack();
            }}
        />
    </GtkBox>
);

const Board = ({ navigation, route }: SplitViewScreenProps<Params, "Board">): ReactNode => {
    const [count, setCount] = useState(0);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkLabel>{`Board ${route.params.title} ${useIsFocused() ? "focused" : "blurred"}`}</GtkLabel>
            <GtkButton
                label={`Cards ${String(count)}`}
                onClicked={() => {
                    setCount(count + 1);
                }}
            />
            <GtkButton
                label="Close board"
                onClicked={() => {
                    navigation.goBack();
                }}
            />
        </GtkBox>
    );
};

const UnsavedBoard = (): ReactNode => {
    usePreventRemove(true, useContext(PreventContext));

    return <GtkLabel>Unsaved board</GtkLabel>;
};

const Cards = ({ navigation }: TabScreenProps<TabParams, "Cards">): ReactNode => (
    <GtkButton
        label="Show notes"
        onClicked={() => {
            navigation.navigate("Notes");
        }}
    />
);

const TabbedBoard = (): ReactNode => (
    <Tabs.Navigator>
        <Tabs.Screen name="Cards" component={Cards} />
        <Tabs.Screen name="Notes">{() => <GtkLabel>Board notes</GtkLabel>}</Tabs.Screen>
    </Tabs.Navigator>
);

const Start = ({ navigation }: StackScreenProps<OuterParams, "Start">): ReactNode => (
    <GtkButton
        label="Start"
        onClicked={() => {
            navigation.navigate("Workspace");
        }}
    />
);

const Boardspace = ({ board = Board, ...navigator }: NavigatorProps & { board?: typeof Board }): ReactNode => (
    <Split.Navigator
        collapsed
        initialRouteName="Board"
        contentPlaceholder={<GtkLabel>No board</GtkLabel>}
        {...navigator}
    >
        <Split.Screen name="Boards" component={Boards} />
        <Split.Screen name="Board" component={board} initialParams={{ title: "home" }} />
        <Split.Screen name="Archive">{() => <GtkLabel>Archived boards</GtkLabel>}</Split.Screen>
    </Split.Navigator>
);

describe.runIf(future.v3KeptSplitViewContent)("split view - kept content (future.v3KeptSplitViewContent)", () => {
    it.each([
        ["Back", () => clickButton("Back")],
        ["Escape", () => pressKeys("Board home focused", "{Escape}")],
        ["goBack", () => clickButton("Close board")],
    ])("keeps the content screen when %s returns to the sidebar", async (_, goBack) => {
        const ref = createNavigationContainerRef<Params>();

        await render(
            <NavigationContainer ref={ref}>
                <Boardspace />
            </NavigationContainer>,
        );

        await clickButton("Cards 0");
        await goBack();
        await screen.findByText("Boards all focused");

        await waitFor(() => {
            expectHidden("Board home blurred");
        });

        expect(ref.getRootState()).toMatchObject({ index: 0, routes: [{ name: "Boards" }, { name: "Board" }] });
        await clickButton("Open work");
        await screen.findByText("Board work focused");
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Cards 1" })).toBeVisible();
        expect(ref.getRootState()).toMatchObject({ index: 1, routes: [{ name: "Boards" }, { name: "Board" }] });
    });

    it("keeps the state of a navigator inside the content", async () => {
        await render(
            <NavigationContainer>
                <Boardspace board={TabbedBoard} screenOptions={{ headerShown: false }} />
            </NavigationContainer>,
        );

        await clickButton("Show notes");
        await screen.findByText("Board notes");
        await clickButton("Back");
        await clickButton("Open work");
        expect(await screen.findByText("Board notes")).toBeVisible();
    });

    it("shows the content beside the sidebar once widened, where goBack clears it", async () => {
        const { rerender } = await render(
            <NavigationContainer>
                <Boardspace />
            </NavigationContainer>,
        );

        await clickButton("Cards 0");
        await clickButton("Back");
        await screen.findByText("Boards all focused");

        await rerender(
            <NavigationContainer>
                <Boardspace collapsed={false} />
            </NavigationContainer>,
        );

        await screen.findByText("Board home focused");
        expectVisible("Boards all blurred");
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Cards 1" })).toBeVisible();
        await clickButton("Close board");
        await screen.findByText("No board");
        expectVisible("Boards all focused");
    });

    it("clears the content when the navigation.pop action runs beside the sidebar", async () => {
        await render(
            <NavigationContainer>
                <Boardspace board={() => <GtkButton label="Pop" actionName="navigation.pop" />} collapsed={false} />
            </NavigationContainer>,
        );

        await clickButton("Pop");
        await screen.findByText("No board");
        expectVisible("Boards all focused");
    });

    it("opens another screen above the kept content", async () => {
        await render(
            <NavigationContainer>
                <Boardspace />
            </NavigationContainer>,
        );

        await clickButton("Cards 0");
        await clickButton("Back");

        const criticals = await collectCriticals(async () => {
            await clickButton("Open archive");
            await screen.findByText("Archived boards");
            await clickButton("Back");
            await screen.findByText("Board home focused");
        });

        expect(criticals).toEqual([]);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Cards 1" })).toBeVisible();
        await clickButton("Back");
        expect(await screen.findByText("Boards all focused")).toBeVisible();
    });

    it.each([
        ["popTo", StackActions.popTo("Board", { title: "work" }), "Board work focused"],
        ["replace", StackActions.replace("Archive"), "Archived boards"],
    ])("applies %s from the sidebar to the kept content", async (_, action, text) => {
        const ref = createNavigationContainerRef<Params>();

        await render(
            <NavigationContainer ref={ref}>
                <Boardspace />
            </NavigationContainer>,
        );

        await clickButton("Back");
        await screen.findByText("Boards all focused");

        await act(() => {
            ref.dispatch(action);
        });

        expect(await screen.findByText(text)).toBeVisible();
        expect(ref.getRootState()?.routes).toHaveLength(2);
        await clickButton("Back");
        expect(await screen.findByText("Boards all focused")).toBeVisible();
    });

    it("removes the kept content with popToTop", async () => {
        const ref = createNavigationContainerRef<Params>();

        await render(
            <NavigationContainer ref={ref}>
                <Boardspace />
            </NavigationContainer>,
        );

        await clickButton("Back");
        await screen.findByText("Boards all focused");

        await act(() => {
            ref.dispatch(StackActions.popToTop());
        });

        expect(ref.getRootState()).toMatchObject({ index: 0, routes: [{ name: "Boards" }] });
        expect(ref.getRootState()?.routes).toHaveLength(1);
        expectVisible("Boards all focused");
    });

    it("keeps the sidebar in front when it changes its own params", async () => {
        await render(
            <NavigationContainer>
                <Boardspace />
            </NavigationContainer>,
        );

        await clickButton("Back");
        await clickButton("Filter");
        await screen.findByText("Boards mine focused");
        expectHidden("Board home blurred");
    });

    it("runs a usePreventRemove callback only once the kept content would be removed", async () => {
        const ref = createNavigationContainerRef<Params>();

        const onPrevent = vi.fn(() => {
            ref.navigate("Archive");
        });

        await render(
            <NavigationContainer ref={ref}>
                <PreventContext value={onPrevent}>
                    <Boardspace board={UnsavedBoard} />
                </PreventContext>
            </NavigationContainer>,
        );

        await clickButton("Back");
        await screen.findByText("Boards all focused");
        expect(onPrevent).not.toHaveBeenCalled();

        await act(() => {
            ref.dispatch(StackActions.popToTop());
        });

        await screen.findByText("Archived boards");
        expect(onPrevent).toHaveBeenCalledTimes(1);
        await clickButton("Back");
        expect(await screen.findByText("Unsaved board")).toBeVisible();
    });

    it("leaves the navigator with goBack from the sidebar", async () => {
        await render(
            <NavigationContainer>
                <Outer.Navigator>
                    <Outer.Screen name="Start" component={Start} />
                    <Outer.Screen name="Workspace" options={{ headerShown: false }}>
                        {() => <Boardspace />}
                    </Outer.Screen>
                </Outer.Navigator>
            </NavigationContainer>,
        );

        await clickButton("Start");
        await clickButton("Close board");
        await clickButton("Leave");
        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Start" })).toBeVisible();
    });

    it.each([
        ["the collapsed prop", {}],
        ["a collapse condition", { collapseCondition: "max-width: 10000px" }],
    ])("restores the sidebar that covered the content under %s", async (_, navigator: NavigatorProps) => {
        const ref = createNavigationContainerRef<Params>();

        const { unmount } = await render(
            <NavigationContainer ref={ref}>
                <Boardspace {...navigator} />
            </NavigationContainer>,
        );

        await clickButton("Close board");
        await screen.findByText("Boards all focused");
        const saved = structuredClone(ref.getRootState());
        await unmount();

        await render(
            <NavigationContainer ref={ref} initialState={saved}>
                <Boardspace {...navigator} />
            </NavigationContainer>,
        );

        await screen.findByText("Boards all focused");

        await waitFor(() => {
            expectHidden("Board home blurred");
        });

        expect(ref.getRootState()).toMatchObject({ index: 0, routes: [{ name: "Boards" }, { name: "Board" }] });
        await clickButton("Open work");
        expect(await screen.findByText("Board work focused")).toBeVisible();
    });

    it.each([
        ["the collapsed prop", { collapsed: false }],
        ["a collapse condition", { collapseCondition: "max-width: 1px" }],
    ])("restores the content beside the sidebar that covered it under %s", async (_, navigator: NavigatorProps) => {
        const ref = createNavigationContainerRef<Params>();
        const routes = [{ name: "Boards" }, { name: "Board", params: { title: "saved" } }] as const;

        await render(
            <NavigationContainer ref={ref} initialState={{ index: 0, routes: [...routes] }}>
                <Boardspace {...navigator} />
            </NavigationContainer>,
        );

        expect(await screen.findByText("Board saved focused")).toBeVisible();
        expectVisible("Boards all blurred");
        expect(ref.getRootState()).toMatchObject({ index: 1 });
    });

    it("opens the last screen of a state without an index", async () => {
        await render(
            <NavigationContainer
                initialState={{ routes: [{ name: "Boards" }, { name: "Board", params: { title: "linked" } }] }}
            >
                <Boardspace />
            </NavigationContainer>,
        );

        expect(await screen.findByText("Board linked focused")).toBeVisible();
    });

    it("returns to the content on Escape from a sidebar at the end", async () => {
        await render(
            <NavigationContainer>
                <Boardspace sidebarPosition="end" />
            </NavigationContainer>,
        );

        await clickButton("Close board");
        await pressKeys("Boards all focused", "{Escape}");
        await screen.findByText("Board home focused");
        expectHidden("Boards all blurred");
    });
});
