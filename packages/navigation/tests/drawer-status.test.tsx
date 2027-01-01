import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkToggleButton } from "@gtkx/jsx/gtk";
import {
    createNavigationContainerRef,
    createStackNavigator,
    DrawerActions,
    NavigationContainer,
    useDrawerStatus,
    useNavigation,
} from "@gtkx/navigation";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import {
    Drawer,
    drawerScreens,
    getDrawerStatus,
    INBOX,
    lastState,
    querySidebarLabel,
    SETTINGS,
    sidebarRow,
    splitView,
    type StateHistory,
    toggleButton,
} from "./helpers/drawer-fixtures.js";

type DrawerParams = { Inbox: undefined; Settings: undefined };

const InnerStack = createStackNavigator();

const clickButton = async (name: string): Promise<void> => {
    await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name }));
};

const SidebarToggle = (): ReactNode => {
    const navigation = useNavigation();
    const isOpen = useDrawerStatus() === "open";

    return (
        <GtkToggleButton
            label="Sidebar"
            active={isOpen}
            onToggled={(button) => {
                if (button.getActive() !== isOpen) {
                    navigation.dispatch(DrawerActions.toggleDrawer());
                }
            }}
        />
    );
};

const StatusLabel = ({ name }: { name: string }): ReactNode => <GtkLabel label={`${name}: ${useDrawerStatus()}`} />;

const StackSection = (): ReactNode => (
    <InnerStack.Navigator screenOptions={{ headerStart: <SidebarToggle /> }}>
        <InnerStack.Screen name="List">{() => <StatusLabel name="Nested" />}</InnerStack.Screen>
    </InnerStack.Navigator>
);

const sidebarToggle = (): Gtk.ToggleButton =>
    screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Sidebar", as: Gtk.ToggleButton });

describe("drawer - useDrawerStatus", () => {
    it("follows the sidebar in the screens and the header of a nested stack", async () => {
        await render(
            <NavigationContainer>
                <Drawer.Navigator>
                    <Drawer.Screen name="Notes" component={StackSection} options={{ headerShown: false }} />
                </Drawer.Navigator>
            </NavigationContainer>,
        );

        expect(await screen.findByText("Nested: open")).toBeVisible();
        expect(sidebarToggle().getActive()).toBe(true);
        await userEvent.click(sidebarToggle());
        expect(await screen.findByText("Nested: closed")).toBeVisible();
        expect(sidebarToggle().getActive()).toBe(false);
        expect(querySidebarLabel("Notes")).toBeNull();
        await userEvent.click(sidebarToggle());
        expect(await screen.findByText("Nested: open")).toBeVisible();
        expect(querySidebarLabel("Notes")).not.toBeNull();
    });

    it("reads the initial status in the drawer's own content", async () => {
        await render(
            <NavigationContainer>
                <Drawer.Navigator defaultStatus="closed" drawerContent={() => <StatusLabel name="Sidebar" />}>
                    <Drawer.Screen name="Notes">{() => <StatusLabel name="Screen" />}</Drawer.Screen>
                </Drawer.Navigator>
            </NavigationContainer>,
        );

        expect(await screen.findByText("Screen: closed")).toBeVisible();
        await userEvent.click(toggleButton());
        expect(await screen.findByText("Sidebar: open")).toBeVisible();
    });

    it("throws outside a drawer navigator", async () => {
        await expect(render(<StatusLabel name="Lost" />)).rejects.toThrow();
    });
});

describe("drawer - status", () => {
    it("closes and reopens the sidebar from the Toggle Sidebar button", async () => {
        const states: StateHistory = [];

        await render(
            <NavigationContainer
                onStateChange={(state) => {
                    states.push(state);
                }}
            >
                <Drawer.Navigator>{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        expect(querySidebarLabel("Settings")).not.toBeNull();
        await userEvent.click(toggleButton());
        expect(querySidebarLabel("Settings")).toBeNull();
        expect(lastState(states).type).toBe("drawer");
        expect(getDrawerStatus(lastState(states))).toBe("closed");
        await userEvent.click(toggleButton());
        expect(querySidebarLabel("Settings")).not.toBeNull();
        expect(getDrawerStatus(lastState(states))).toBe("open");
    });

    it("opens, closes and toggles the drawer through DrawerActions dispatched from a screen", async () => {
        await render(
            <NavigationContainer>
                <Drawer.Navigator defaultStatus="closed">{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        expect(querySidebarLabel("Settings")).toBeNull();
        await clickButton("Open drawer");
        expect(querySidebarLabel("Settings")).not.toBeNull();
        await clickButton("Close drawer");
        expect(querySidebarLabel("Settings")).toBeNull();
        await clickButton("Toggle drawer");
        expect(querySidebarLabel("Settings")).not.toBeNull();
        await clickButton("Toggle drawer");
        expect(querySidebarLabel("Settings")).toBeNull();
    });

    it("starts with the sidebar hidden when defaultStatus is closed", async () => {
        const states: StateHistory = [];

        await render(
            <NavigationContainer
                onStateChange={(state) => {
                    states.push(state);
                }}
            >
                <Drawer.Navigator defaultStatus="closed">{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        expect(querySidebarLabel("Inbox")).toBeNull();
        expect(splitView()).toHaveObjectProperty("show-sidebar", false);
        expect(states).toEqual([]);
    });

    it("starts closed when collapsed and overlays the content when opened", async () => {
        await render(
            <NavigationContainer>
                <Drawer.Navigator collapsed>{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        expect(querySidebarLabel("Settings")).toBeNull();
        expect(splitView()).toHaveObjectProperty("collapsed", true);
        await userEvent.click(toggleButton());
        expect(querySidebarLabel("Settings")).not.toBeNull();
        expect(screen.getByText("Inbox Content")).toBeVisible();
        expect(splitView()).toHaveObjectProperty("show-sidebar", true);
    });

    it("switches content and closes the drawer when the app navigates while collapsed", async () => {
        const ref = createNavigationContainerRef<DrawerParams>();

        await render(
            <NavigationContainer ref={ref}>
                <Drawer.Navigator collapsed>{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        await userEvent.click(toggleButton());
        expect(querySidebarLabel("Settings")).not.toBeNull();

        await act(() => {
            ref.navigate("Settings");
        });

        await screen.findByText("Settings Content");
        expect(screen.queryByText("Inbox Content")).toBeNull();
        expect(querySidebarLabel("Settings")).toBeNull();
    });

    it("returns to the initial status after toggling the sidebar twice", async () => {
        const ref = createNavigationContainerRef<DrawerParams>();

        await render(
            <NavigationContainer ref={ref}>
                <Drawer.Navigator collapsed>{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        const toggle = () =>
            act(() => {
                ref.dispatch(DrawerActions.toggleDrawer());
            });

        await screen.findByText("Inbox Content");
        await userEvent.click(toggleButton());
        expect(querySidebarLabel("Settings")).not.toBeNull();
        await toggle();
        expect(querySidebarLabel("Settings")).toBeNull();
        await clickButton("Toggle drawer");
        expect(querySidebarLabel("Settings")).not.toBeNull();
        await toggle();
        expect(querySidebarLabel("Settings")).toBeNull();
    });

    it("closes the drawer when the focused row is activated while collapsed", async () => {
        await render(
            <NavigationContainer>
                <Drawer.Navigator collapsed>{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        await userEvent.click(toggleButton());
        await userEvent.click(sidebarRow("Inbox"));
        await screen.findByText("Inbox Content");
        expect(screen.queryByText("Settings Content")).toBeNull();
        expect(querySidebarLabel("Inbox")).toBeNull();
    });

    it("closes the drawer when a row is activated while collapsed", async () => {
        const states: StateHistory = [];

        await render(
            <NavigationContainer
                onStateChange={(state) => {
                    states.push(state);
                }}
            >
                <Drawer.Navigator collapsed>{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        await userEvent.click(toggleButton());
        await userEvent.click(sidebarRow("Settings"));
        await screen.findByText("Settings Content");
        expect(querySidebarLabel("Inbox")).toBeNull();
        expect(getDrawerStatus(lastState(states))).toBe("closed");
    });
});
