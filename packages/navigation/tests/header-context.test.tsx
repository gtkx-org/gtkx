import type { HeaderOptions, NavigationProp, RouteProp } from "@gtkx/navigation";
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import {
    createDrawerNavigator,
    createSplitViewNavigator,
    createStackNavigator,
    createTabNavigator,
    createTabViewNavigator,
    NavigationContainer,
    useIsFocused,
    useNavigation,
    useRoute,
} from "@gtkx/navigation";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

type Params = { First: { id: string }; Second: { id: string } };
type ScreenOptions = HeaderOptions & { header?: () => ReactNode };
type NavigatorProps = { options: ScreenOptions };

const Stack = createStackNavigator<Params>();
const SplitView = createSplitViewNavigator<Params>();
const TabView = createTabViewNavigator<Params>();
const Tabs = createTabNavigator<Params>();
const Drawer = createDrawerNavigator<Params>();
const Outer = createStackNavigator<{ Outer: undefined }>();

const HeaderButton = ({ slot }: { slot: string }): ReactNode => {
    const navigation = useNavigation<NavigationProp<Params>>();
    const route = useRoute<RouteProp<Params>>();
    const isFocused = useIsFocused();

    return (
        <GtkButton
            label={`${slot}: ${route.name} ${route.params.id} ${isFocused ? "focused" : "blurred"}`}
            onClicked={() => {
                navigation.navigate("Second", { id: "2" });
            }}
        />
    );
};

const Content = (): ReactNode => <GtkLabel>{`${useRoute().name} content`}</GtkLabel>;

const navigators = {
    stack: ({ options }) => (
        <Stack.Navigator screenOptions={options}>
            <Stack.Screen name="First" component={Content} initialParams={{ id: "1" }} />
            <Stack.Screen name="Second" component={Content} />
        </Stack.Navigator>
    ),
    "split view": ({ options }) => (
        <SplitView.Navigator screenOptions={options}>
            <SplitView.Screen name="First" component={Content} initialParams={{ id: "1" }} />
            <SplitView.Screen name="Second" component={Content} />
        </SplitView.Navigator>
    ),
    "tab view": ({ options }) => (
        <TabView.Navigator screenOptions={options}>
            <TabView.Screen name="First" component={Content} initialParams={{ id: "1" }} />
            <TabView.Screen name="Second" component={Content} />
        </TabView.Navigator>
    ),
    tabs: ({ options }) => (
        <Tabs.Navigator screenOptions={options}>
            <Tabs.Screen name="First" component={Content} initialParams={{ id: "1" }} />
            <Tabs.Screen name="Second" component={Content} />
        </Tabs.Navigator>
    ),
    drawer: ({ options }) => (
        <Drawer.Navigator screenOptions={options}>
            <Drawer.Screen name="First" component={Content} initialParams={{ id: "1" }} />
            <Drawer.Screen name="Second" component={Content} />
        </Drawer.Navigator>
    ),
} satisfies Record<string, (props: NavigatorProps) => ReactNode>;

const headers: [string, ScreenOptions, [string, ...string[]]][] = [
    [
        "the header bar's title, start and end",
        {
            headerTitle: <HeaderButton slot="title" />,
            headerStart: <HeaderButton slot="start" />,
            headerEnd: <HeaderButton slot="end" />,
        },
        ["end", "title", "start"],
    ],
    ["a custom header", { header: () => <HeaderButton slot="header" /> }, ["header"]],
];

const findButton = (name: string): Promise<Gtk.Widget> => screen.findByRole(Gtk.AccessibleRole.BUTTON, { name });

describe.each(Object.entries(navigators))("%s - header context", (_, Navigator) => {
    it.each(headers)("gives %s its screen's navigation and route", async (_, options, [clicked, ...others]) => {
        await render(
            <NavigationContainer>
                <Navigator options={options} />
            </NavigationContainer>,
        );

        for (const slot of others) {
            expect(await findButton(`${slot}: First 1 focused`)).toBeVisible();
        }

        await userEvent.click(await findButton(`${clicked}: First 1 focused`));
        expect(await screen.findByText("Second content")).toBeVisible();

        for (const slot of [clicked, ...others]) {
            expect(await findButton(`${slot}: Second 2 focused`)).toBeVisible();
        }
    });

    it("gives a nested navigator's header content the inner route", async () => {
        await render(
            <NavigationContainer>
                <Outer.Navigator>
                    <Outer.Screen name="Outer" options={{ headerShown: false }}>
                        {() => <Navigator options={{ headerEnd: <HeaderButton slot="end" /> }} />}
                    </Outer.Screen>
                </Outer.Navigator>
            </NavigationContainer>,
        );

        await userEvent.click(await findButton("end: First 1 focused"));
        expect(await findButton("end: Second 2 focused")).toBeVisible();
    });
});

describe.each([
    ["stack", navigators.stack],
    ["split view", navigators["split view"]],
])("%s - header context of an unfocused screen", (_, Navigator) => {
    it("keeps the first screen's header in that screen's context after the second one opens", async () => {
        await render(
            <NavigationContainer>
                <Navigator options={{ headerEnd: <HeaderButton slot="end" /> }} />
            </NavigationContainer>,
        );

        const first = await findButton("end: First 1 focused");
        await userEvent.click(first);
        await findButton("end: Second 2 focused");
        expect(first).toHaveObjectProperty("label", "end: First 1 blurred");
    });
});
