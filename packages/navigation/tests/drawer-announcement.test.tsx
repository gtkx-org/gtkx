import type { DrawerNavigationProp, NavigationContainerRefWithCurrent } from "@gtkx/navigation";
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel, GtkWindow } from "@gtkx/jsx/gtk";
import { createNavigationContainerRef, DrawerItemList, NavigationContainer, useNavigation } from "@gtkx/navigation";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { expect, it, vi } from "vitest";
import { Drawer, INBOX, SETTINGS, sidebarList, sidebarRow, toggleButton } from "./helpers/drawer-fixtures.js";
import { getAncestor } from "./helpers/widget-ancestors.js";

type Routes = { Inbox: undefined; Settings: undefined };

type AppProps = {
    ref?: NavigationContainerRefWithCurrent<Routes>;
    title?: string;
    isEmpty?: boolean;
    collapsed?: boolean;
    hasOwnSidebar?: boolean;
};

const Screen = ({ text, next }: { text: string; next: keyof Routes }): ReactNode => {
    const navigation = useNavigation<DrawerNavigationProp<Routes>>();

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkLabel>{text}</GtkLabel>
            <GtkButton
                label={`Open ${next}`}
                onClicked={() => {
                    navigation.navigate(next);
                }}
            />
        </GtkBox>
    );
};

const openButton = (name: keyof Routes): Gtk.Widget =>
    screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: `Open ${name}` });

const spyOnAnnouncements = () => {
    const announce = vi.spyOn(getAncestor(openButton("Settings"), Gtk.Window), "announce");

    return () => announce.mock.calls.map(([message]) => message);
};

const App = ({ ref, title, isEmpty = false, collapsed, hasOwnSidebar = true }: AppProps): ReactNode => (
    <NavigationContainer ref={ref}>
        <Drawer.Navigator
            collapsed={collapsed}
            drawerContent={hasOwnSidebar ? (props) => <DrawerItemList {...props} /> : undefined}
        >
            <Drawer.Screen name="Inbox">{() => <Screen text={INBOX.text} next="Settings" />}</Drawer.Screen>
            <Drawer.Screen name="Settings" options={{ title }}>
                {() => (isEmpty ? null : <Screen text={SETTINGS.text} next="Inbox" />)}
            </Drawer.Screen>
        </Drawer.Navigator>
    </NavigationContainer>
);

it("announces the title of a screen opened from inside the content", async () => {
    const { rerender } = await render(<App title="Preferences" />);
    await screen.findByText(INBOX.text);
    const messages = spyOnAnnouncements();
    await userEvent.click(openButton("Settings"));
    await screen.findByText(SETTINGS.text);
    expect(messages()).toEqual(["Preferences"]);
    await rerender(<App title="Setup" />);
    expect(messages()).toEqual(["Preferences"]);
    await userEvent.click(openButton("Inbox"));
    await screen.findByText(INBOX.text);
    expect(messages()).toEqual(["Preferences", "Inbox"]);
});

it("announces a screen that has nothing to focus", async () => {
    await render(<App isEmpty />);
    await screen.findByText(INBOX.text);
    const messages = spyOnAnnouncements();
    await userEvent.click(openButton("Settings"));
    expect(messages()).toEqual(["Settings"]);
});

it("does not announce a screen beside the default sidebar", async () => {
    await render(<App hasOwnSidebar={false} />);
    await screen.findByText(INBOX.text);
    const messages = spyOnAnnouncements();
    await userEvent.click(openButton("Settings"));
    await screen.findByText(SETTINGS.text);
    expect(messages()).toEqual([]);
});

it("does not announce a screen chosen in the sidebar", async () => {
    await render(<App />);
    await screen.findByText(INBOX.text);
    const messages = spyOnAnnouncements();
    await userEvent.click(sidebarRow("Settings"));
    await screen.findByText(SETTINGS.text);
    expect(messages()).toEqual([]);
});

it("does not announce a screen chosen in a sidebar that closes and gives the focus to the content", async () => {
    await render(<App collapsed />);
    await screen.findByText(INBOX.text);
    const messages = spyOnAnnouncements();
    await userEvent.click(toggleButton());
    await userEvent.keyboard(sidebarList(), "{ArrowDown}{Enter}");
    await screen.findByText(SETTINGS.text);

    await waitFor(() => {
        expect(toggleButton()).toHaveFocus();
    });

    expect(messages()).toEqual([]);
});

it("does not announce a screen that another window opens", async () => {
    const navigation = createNavigationContainerRef<Routes>();

    await render(
        <>
            <App ref={navigation} />
            <GtkWindow title="Remote">
                <GtkButton label="Show settings" onClicked={() => navigation.navigate("Settings")} />
            </GtkWindow>
        </>,
    );

    await screen.findByText(INBOX.text);
    openButton("Settings").grabFocus();
    const messages = spyOnAnnouncements();
    await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Show settings" }));
    await screen.findByText(SETTINGS.text);
    expect(messages()).toEqual([]);
});
