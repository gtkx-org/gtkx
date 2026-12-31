/// <reference types="@gtkx/react/env" />
import type { ComponentProps, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import {
    CommonActions,
    createNavigationContainerRef,
    createSplitViewNavigator,
    createStackNavigator,
    createTabNavigator,
    NavigationContainer,
    type StackScreenProps,
    usePreventRemove,
} from "@gtkx/navigation";
import { act, render, screen, userEvent, within } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { clickButton } from "./helpers/split-view-fixtures.js";
import { getAncestor } from "./helpers/widget-ancestors.js";

type Params = { Sidebar: undefined; Note: undefined };
type FolderParams = { Folders: undefined; Folder: undefined };
type OuterParams = { Home: undefined; Notes: undefined };
type NavigatorProps = Partial<Omit<ComponentProps<typeof Split.Navigator>, "children">>;
type NotesProps = NavigatorProps & { sidebar: () => ReactNode; note?: () => ReactNode };

const Split = createSplitViewNavigator<Params>();
const Tabs = createTabNavigator<{ All: undefined; Search: undefined }>();
const FolderStack = createStackNavigator<FolderParams>();
const Outer = createStackNavigator<OuterParams>();

const TabbedSidebar = (): ReactNode => (
    <Tabs.Navigator>
        <Tabs.Screen name="All">{() => <GtkLabel label="All notes" />}</Tabs.Screen>
        <Tabs.Screen name="Search">{() => <GtkLabel label="Found notes" />}</Tabs.Screen>
    </Tabs.Navigator>
);

const Folders = ({ navigation }: StackScreenProps<FolderParams, "Folders">): ReactNode => (
    <GtkButton
        label="Open folder"
        onClicked={() => {
            navigation.navigate("Folder");
        }}
    />
);

const StackedSidebar = (): ReactNode => (
    <FolderStack.Navigator>
        <FolderStack.Screen name="Folders" component={Folders} />
        <FolderStack.Screen name="Folder">{() => <GtkLabel label="Folder notes" />}</FolderStack.Screen>
    </FolderStack.Navigator>
);

const PlainSidebar = (): ReactNode => <GtkLabel label="Note list" />;

const Note = (): ReactNode => {
    const [count, setCount] = useState(0);

    return (
        <GtkButton
            label={`Edits ${String(count)}`}
            onClicked={() => {
                setCount(count + 1);
            }}
        />
    );
};

const Notes = ({ sidebar, note = Note, ...navigator }: NotesProps): ReactNode => (
    <Split.Navigator initialRouteName="Note" {...navigator}>
        <Split.Screen name="Sidebar" component={sidebar} />
        <Split.Screen name="Note" component={note} />
    </Split.Navigator>
);

const NestedNotes = (props: NavigatorProps): ReactNode => (
    <NavigationContainer initialState={{ index: 1, routes: [{ name: "Home" }, { name: "Notes" }] }}>
        <Outer.Navigator>
            <Outer.Screen name="Home">{() => <GtkLabel label="Home page" />}</Outer.Screen>
            <Outer.Screen name="Notes" options={{ headerShown: false }}>
                {() => <Notes initialRouteName="Sidebar" sidebar={PlainSidebar} {...props} />}
            </Outer.Screen>
        </Outer.Navigator>
    </NavigationContainer>
);

const openSearch = async (): Promise<void> => {
    await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Search" }));
};

const openFolder = (): Promise<void> => clickButton("Open folder");

describe("split view - navigators in the sidebar", () => {
    it.each([
        ["a tab opens", TabbedSidebar, openSearch, "Found notes"],
        ["navigate opens a page", StackedSidebar, openFolder, "Folder notes"],
    ])("keeps the content beside the sidebar when %s there", async (_, sidebar, openPage, text) => {
        await render(
            <NavigationContainer>
                <Notes sidebar={sidebar} />
            </NavigationContainer>,
        );

        await clickButton("Edits 0");
        await openPage();
        expect(await screen.findByText(text)).toBeVisible();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Edits 1" })).toBeVisible();
    });

    it("keeps a content screen that prevents its removal when a tab opens in the sidebar", async () => {
        const onPrevent = vi.fn();

        const UnsavedNote = (): ReactNode => {
            usePreventRemove(true, onPrevent);

            return <GtkLabel label="Unsaved note" />;
        };

        await render(
            <NavigationContainer>
                <Notes sidebar={TabbedSidebar} note={UnsavedNote} />
            </NavigationContainer>,
        );

        await openSearch();
        await screen.findByText("Found notes");
        expect(screen.getByText("Unsaved note")).toBeVisible();
        expect(onPrevent).not.toHaveBeenCalled();
    });

    it.runIf(future.v3KeptSplitViewContent)(
        "shows the collapsed sidebar and keeps the content when navigate opens a tab there",
        async () => {
            const ref = createNavigationContainerRef<Params>();

            await render(
                <NavigationContainer ref={ref}>
                    <Notes sidebar={TabbedSidebar} collapsed />
                </NavigationContainer>,
            );

            await clickButton("Edits 0");
            const target = ref.getRootState()?.routes[0]?.state?.key;

            await act(() => {
                ref.dispatch({ ...CommonActions.navigate("Search"), target });
            });

            expect(await screen.findByText("Found notes")).toBeVisible();
            expect(ref.getRootState()).toMatchObject({ index: 0, routes: [{ name: "Sidebar" }, { name: "Note" }] });

            await act(() => {
                ref.navigate("Note");
            });

            expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Edits 1" })).toBeVisible();
        },
    );
});

describe("split view - leaving from the sidebar", () => {
    it.each(["start", "end"] as const)(
        "returns to the previous screen with the Back button of a collapsed sidebar at the %s",
        async (sidebarPosition) => {
            await render(<NestedNotes collapsed sidebarPosition={sidebarPosition} />);
            await screen.findByText("Note list");
            await clickButton("Back");
            expect(await screen.findByText("Home page")).toBeVisible();
        },
    );

    it("returns to the previous screen with the Back button of a sidebar beside the content", async () => {
        await render(<NestedNotes />);
        const sidebar = within(getAncestor(await screen.findByText("Note list"), Adw.NavigationPage));
        await userEvent.click(sidebar.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" }));
        expect(await screen.findByText("Home page")).toBeVisible();
    });

    it("hides the Back button of the sidebar with headerBackVisible", async () => {
        await render(<NestedNotes collapsed screenOptions={{ headerBackVisible: false }} />);
        await screen.findByText("Note list");
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" })).toBeNull();
    });

    it.each(["start", "end"] as const)(
        "shows no Back button in a collapsed sidebar at the %s with no screen to return to",
        async (sidebarPosition) => {
            await render(
                <NavigationContainer>
                    <Notes
                        initialRouteName="Sidebar"
                        sidebar={PlainSidebar}
                        collapsed
                        sidebarPosition={sidebarPosition}
                    />
                </NavigationContainer>,
            );

            await screen.findByText("Note list");
            expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" })).toBeNull();
        },
    );
});
