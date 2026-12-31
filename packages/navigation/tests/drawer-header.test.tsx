import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { NavigationContainer } from "@gtkx/navigation";
import { render, screen, userEvent } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import {
    Drawer,
    drawerScreens,
    INBOX,
    querySidebarLabel,
    SETTINGS,
    sidebarList,
    sidebarRow,
    toggleButton,
} from "./helpers/drawer-fixtures.js";

const TRANSLATED_NAME = "Mostra barra laterale";

const TranslatedDrawer = ({ label }: { label?: string }): ReactNode => (
    <NavigationContainer>
        <Drawer.Navigator screenOptions={{ drawerToggleLabel: label }}>
            {drawerScreens([INBOX, SETTINGS])}
        </Drawer.Navigator>
    </NavigationContainer>
);

const expectPressed = (pressed: boolean): void => {
    expect(screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Toggle Sidebar", pressed })).toBe(
        toggleButton(),
    );
};

const queryPage = (name: string): Gtk.Accessible | null =>
    screen.queryByRole(Gtk.AccessibleRole.TAB_PANEL, { name, as: Gtk.Accessible });

describe("drawer - content pane", () => {
    it("is named by the open screen, whose page has no name of its own", async () => {
        await render(
            <NavigationContainer>
                <Drawer.Navigator>
                    {drawerScreens([INBOX, { ...SETTINGS, options: { title: "Preferences", drawerLabel: "Setup" } }])}
                </Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        const pane = screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "Inbox" });
        expect(queryPage("Inbox")).toBeNull();
        await userEvent.click(sidebarRow("Setup"));
        await screen.findByText("Settings Content");
        expect(screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "Preferences" })).toBe(pane);
        expect(queryPage("Preferences")).toBeNull();
    });
});

describe("drawer - sidebar button", () => {
    it("takes its name and tooltip from drawerToggleLabel", async () => {
        const { rerender } = await render(<TranslatedDrawer label={TRANSLATED_NAME} />);
        await screen.findByText("Inbox Content");
        const button = toggleButton(TRANSLATED_NAME);
        expect(button.getTooltipText()).toBe(TRANSLATED_NAME);
        await rerender(<TranslatedDrawer />);
        expect(toggleButton()).toBe(button);
        expect(button.getTooltipText()).toBe("Toggle Sidebar");
    });

    it.runIf(future.v3DrawerToggleButton)("is pressed while the sidebar shows", async () => {
        await render(
            <NavigationContainer>
                <Drawer.Navigator>{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        expectPressed(true);
        await userEvent.click(toggleButton());
        expect(querySidebarLabel("Settings")).toBeNull();
        expectPressed(false);
        await userEvent.click(toggleButton());
        expect(querySidebarLabel("Settings")).not.toBeNull();
        expectPressed(true);
    });

    it.runIf(future.v3DrawerToggleButton)("is released when the collapsed sidebar closes by itself", async () => {
        await render(
            <NavigationContainer>
                <Drawer.Navigator collapsed>{drawerScreens([INBOX, SETTINGS])}</Drawer.Navigator>
            </NavigationContainer>,
        );

        await screen.findByText("Inbox Content");
        expectPressed(false);
        await userEvent.click(toggleButton());
        expectPressed(true);
        await userEvent.keyboard(sidebarList(), "{Escape}");
        expect(querySidebarLabel("Settings")).toBeNull();
        expectPressed(false);
        await userEvent.click(toggleButton());
        await userEvent.click(sidebarRow("Settings"));
        await screen.findByText("Settings Content");
        expectPressed(false);
    });
});
