import type { ReactElement, ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwHeaderBar, AdwWindowTitle } from "@gtkx/jsx/adw";
import { GtkLabel } from "@gtkx/jsx/gtk";
import {
    createTabNavigator,
    createTabViewNavigator,
    NavigationContainer,
    type StackNavigationOptions,
    type TabHeaderProps,
    type TabViewScreenProps,
    type TabViewTarget,
} from "@gtkx/navigation";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, expectTypeOf, it } from "vitest";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3ExactNavigationTypes: true;
        v3ExactPropTypes: true;
    }
}

type Params = { Document: { title: string }; Settings: undefined };

const Views = createTabViewNavigator<Params>();
const Tabs = createTabNavigator();

const Document = ({ route }: TabViewScreenProps<Params, "Document">): ReactNode => (
    <GtkLabel label={`${route.params.title} content`} />
);

const Settings = (): ReactNode => <GtkLabel label="Settings content" />;
const Inbox = (): ReactNode => <GtkLabel label="Inbox content" />;

const Header = ({ viewSwitcher, options }: TabHeaderProps): ReactNode => (
    <AdwHeaderBar titleWidget={viewSwitcher ?? <AdwWindowTitle title={options.title ?? ""} />} />
);

describe("navigator types under future.v3ExactNavigationTypes", () => {
    it("let onCreateTab name only the screens of its navigator, with their params", async () => {
        expectTypeOf<{ name: "Document"; params: { title: string } }>().toExtend<TabViewTarget<Params>>();
        expectTypeOf<{ name: "Settings" }>().toExtend<TabViewTarget<Params>>();
        expectTypeOf<{ name: "Documnet" }>().not.toExtend<TabViewTarget<Params>>();
        expectTypeOf<{ name: "Document"; params: { titel: number } }>().not.toExtend<TabViewTarget<Params>>();
        expectTypeOf<{ name: string; params?: object }>().toExtend<TabViewTarget>();

        await render(
            <NavigationContainer>
                <Views.Navigator
                    overview={{
                        open: true,
                        enableNewTab: true,
                        onCreateTab: () => ({ name: "Document", params: { title: "Created" } }),
                    }}
                >
                    <Views.Screen name="Settings" component={Settings} />
                    <Views.Screen name="Document" component={Document} />
                </Views.Navigator>
            </NavigationContainer>,
        );

        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "New Tab" }));
        expect(await screen.findByText("Created content")).toBeVisible();
    });

    it("let a custom tab header place the view switcher in a header bar", async () => {
        expectTypeOf<TabHeaderProps["viewSwitcher"]>().toEqualTypeOf<ReactElement | undefined>();

        await render(
            <NavigationContainer>
                <Tabs.Navigator screenOptions={{ header: (props) => <Header {...props} /> }}>
                    <Tabs.Screen name="Inbox" component={Inbox} />
                    <Tabs.Screen name="Sent" component={Settings} />
                </Tabs.Navigator>
            </NavigationContainer>,
        );

        expect(await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Inbox" })).toBeVisible();
    });
});

describe("header options under future.v3ExactPropTypes", () => {
    it.each(["headerStart", "headerEnd"] as const)("take elements and no text as %s", async (option) => {
        expectTypeOf<ReactElement>().toExtend<StackNavigationOptions[typeof option]>();
        expectTypeOf<ReactElement[]>().toExtend<StackNavigationOptions[typeof option]>();
        expectTypeOf<string>().not.toExtend<StackNavigationOptions[typeof option]>();
        expectTypeOf<number>().not.toExtend<StackNavigationOptions[typeof option]>();

        await render(
            <NavigationContainer>
                <Tabs.Navigator screenOptions={{ [option]: <GtkLabel label="Beside the title" /> }}>
                    <Tabs.Screen name="Inbox" component={Inbox} />
                </Tabs.Navigator>
            </NavigationContainer>,
        );

        expect(await screen.findByText("Beside the title")).toBeVisible();
    });
});
