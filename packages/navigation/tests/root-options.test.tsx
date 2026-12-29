import type { NavigationContainerRefWithCurrent, NavigationProp } from "@gtkx/navigation";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwWindow } from "@gtkx/jsx/adw";
import { GtkButton } from "@gtkx/jsx/gtk";
import {
    createNavigationContainerRef,
    createTabNavigator,
    NavigationContainer,
    useNavigation,
    useNavigationContainerRef,
    useRootNavigationOptions,
} from "@gtkx/navigation";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { describe, expect, expectTypeOf, it } from "vitest";
import { Home, RootStack, type RootParams, Stack } from "./helpers/container-fixtures.js";

type TabParams = { Notes: undefined; Trash: undefined };

type TitledWindowProps<ParamList extends object> = {
    navigationRef: NavigationContainerRefWithCurrent<ParamList>;
    containerKey?: string | null;
    children: () => ReactNode;
};

const Tabs = createTabNavigator<TabParams>();

const TitledWindow = <ParamList extends TabParams | RootParams>({
    navigationRef,
    containerKey = "container",
    children,
}: TitledWindowProps<ParamList>): ReactNode => {
    const title = useRootNavigationOptions(navigationRef, (options) => options.title);
    expectTypeOf(title).toEqualTypeOf<string | undefined>();

    return (
        <AdwWindow title={title ?? "Untitled"}>
            {containerKey === null ? null : (
                <NavigationContainer key={containerKey} ref={navigationRef}>
                    {children()}
                </NavigationContainer>
            )}
        </AdwWindow>
    );
};

const Editor = (): ReactNode => {
    const navigation = useNavigation<NavigationProp<RootParams>>();

    return (
        <GtkButton
            label="Rename"
            onClicked={() => {
                navigation.setOptions({ title: "Renamed" });
            }}
        />
    );
};

const EditorStack = (): ReactNode => (
    <Stack.Navigator>
        <Stack.Screen name="Home" component={Home} options={{ title: "All Notes" }} />
        <Stack.Screen
            name="Details"
            component={Editor}
            options={({ route }) => ({ title: `Note ${route.params.id}` })}
        />
    </Stack.Navigator>
);

const App = (): ReactNode => {
    const navigation = useNavigationContainerRef<RootParams>();

    return <TitledWindow navigationRef={navigation}>{() => <EditorStack />}</TitledWindow>;
};

const expectTitle = (title: string): Promise<void> =>
    waitFor(() => {
        const window = screen.getByRole(Gtk.AccessibleRole.WINDOW, { as: Adw.Window });
        expect(window.getTitle()).toBe(title);
    });

describe("container - options of the focused screen", () => {
    it("title the window after the screen, through navigation and setOptions", async () => {
        await render(<App />);
        await expectTitle("All Notes");
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Go to details" }));
        await expectTitle("Note 42");
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Rename" }));
        await expectTitle("Renamed");
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" }));
        await expectTitle("All Notes");
    });

    it("are undefined for a screen without the option", async () => {
        const ref = createNavigationContainerRef<RootParams>();
        await render(<TitledWindow navigationRef={ref}>{() => <RootStack />}</TitledWindow>);
        await expectTitle("Untitled");

        await act(() => {
            ref.navigate("Details", { id: "1" });
        });

        await expectTitle("Details Page");
    });

    it("come from the innermost navigator", async () => {
        const ref = createNavigationContainerRef<TabParams>();

        await render(
            <TitledWindow navigationRef={ref}>
                {() => (
                    <Tabs.Navigator>
                        <Tabs.Screen name="Notes" component={EditorStack} options={{ title: "Notes Tab" }} />
                        <Tabs.Screen name="Trash" component={Home} options={{ title: "Trash Tab" }} />
                    </Tabs.Navigator>
                )}
            </TitledWindow>,
        );

        await expectTitle("All Notes");

        await act(() => {
            ref.navigate("Trash");
        });

        await expectTitle("Trash Tab");

        await act(() => {
            ref.navigate("Notes");
        });

        await expectTitle("All Notes");
    });

    it("follow a container that replaces the one holding the ref", async () => {
        const ref = createNavigationContainerRef<RootParams>();

        const draw = (containerKey: string | null): ReactNode => (
            <TitledWindow navigationRef={ref} containerKey={containerKey}>
                {() => <EditorStack />}
            </TitledWindow>
        );

        const { rerender } = await render(draw("first"));

        await act(() => {
            ref.navigate("Details", { id: "1" });
        });

        await expectTitle("Note 1");
        await rerender(draw("second"));
        await expectTitle("All Notes");

        await act(() => {
            ref.navigate("Details", { id: "2" });
        });

        await expectTitle("Note 2");
        await rerender(draw(null));
        await expectTitle("Untitled");
    });
});
