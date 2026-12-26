import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkDragSource, GtkDropTarget, GtkLabel } from "@gtkx/jsx/gtk";
import {
    createTabNavigator,
    NavigationContainer,
    type TabBarProps,
    type TabHeaderProps,
    type TabNavigatorProps,
} from "@gtkx/navigation";
import { render, screen, userEvent } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { expectSelectedTab, expectUnselectedTab, findTab, getAncestor, TabsApp } from "./helpers/tab-fixtures.js";

type ViewTabsProps = TabBarProps & { onMove?: (name: string, before: string) => void };

type ViewsAppProps = { navigator?: Omit<TabNavigatorProps, "children" | "tabBar"> };

const Views = createTabNavigator();

const ViewTabs = ({ state, descriptors, navigation, onMove }: ViewTabsProps): ReactNode => (
    <GtkBox accessibleRole={Gtk.AccessibleRole.TAB_LIST}>
        {state.routes.map(({ key, name, params }, index) => (
            <GtkButton
                key={key}
                label={descriptors[key]?.options.tabBarLabel ?? name}
                accessibleRole={Gtk.AccessibleRole.TAB}
                accessibleSelected={index === state.index}
                onClicked={() => {
                    const event = navigation.emit({ type: "tabPress", target: key, canPreventDefault: true });

                    if (!event.defaultPrevented) {
                        navigation.navigate(name, params);
                    }
                }}
                controllers={
                    <>
                        <GtkDragSource
                            actions={Gdk.DragAction.MOVE}
                            onPrepare={(_x, _y, self) => {
                                self.setState(Gtk.EventSequenceState.CLAIMED);

                                return Gdk.ContentProvider.newForValue(name);
                            }}
                        />
                        <GtkDropTarget
                            types={[GObject.TYPE_STRING]}
                            actions={Gdk.DragAction.MOVE}
                            onDrop={(value) => {
                                onMove?.(value.getString() ?? "", name);

                                return true;
                            }}
                        />
                    </>
                }
            />
        ))}
    </GtkBox>
);

const ViewsApp = ({ navigator }: ViewsAppProps): ReactNode => {
    const [names, setNames] = useState(["Table", "Board", "Overdue"]);

    const move = (name: string, before: string): void => {
        setNames((current) => {
            const others = current.filter((candidate) => candidate !== name);

            return others.toSpliced(others.indexOf(before), 0, name);
        });
    };

    return (
        <NavigationContainer>
            <Views.Navigator {...navigator} tabBar={(props) => <ViewTabs {...props} onMove={move} />}>
                {names.map((name) => (
                    <Views.Screen key={name} name={name} options={{ tabBarLabel: `${name} view` }}>
                        {() => <GtkLabel label={`${name} content`} />}
                    </Views.Screen>
                ))}
            </Views.Navigator>
        </NavigationContainer>
    );
};

const tabNames = (): (string | null)[] =>
    screen.getAllByRole(Gtk.AccessibleRole.TAB).map((tab) => (tab instanceof Gtk.Button ? tab.getLabel() : null));

describe("tabs - custom tab bar", () => {
    it("draws the tabs in the header bar from the options of every screen", async () => {
        await render(<ViewsApp />);
        const tab = await findTab("Overdue view");
        expect(getAncestor(tab, Adw.HeaderBar)).toHaveObjectProperty("showEndTitleButtons", true);
        expect(tabNames()).toEqual(["Table view", "Board view", "Overdue view"]);

        await userEvent.click(tab);
        expect(await screen.findByText("Overdue content")).toBeVisible();
        expectSelectedTab("Overdue view");
        expectUnselectedTab("Table view");
    });

    it("draws the tabs below the content in place of the switcher bar", async () => {
        await render(<ViewsApp navigator={{ tabBarPosition: "bottom" }} />);
        const tab = await findTab("Overdue view");
        expect(tab.getAncestor(Adw.HeaderBar)).toBeNull();
        expect(tabNames()).toEqual(["Table view", "Board view", "Overdue view"]);

        await userEvent.click(tab);
        expect(await screen.findByText("Overdue content")).toBeVisible();
    });

    it.each(["top", "bottom"] as const)("reorders the tabs of a %s bar by a drag", async (tabBarPosition) => {
        await render(<ViewsApp navigator={{ tabBarPosition }} />);
        await userEvent.click(await findTab("Board view"));
        await userEvent.dragAndDrop(await findTab("Overdue view"), await findTab("Table view"));
        expect(tabNames()).toEqual(["Overdue view", "Table view", "Board view"]);
        expectSelectedTab("Board view");
        expect(screen.getByText("Board content")).toBeVisible();
    });

    it("lets a screen prevent the press of its tab", async () => {
        const targets: (string | undefined)[] = [];
        await render(
            <TabsApp
                navigator={{ tabBar: (props) => <ViewTabs {...props} /> }}
                listeners={{
                    Second: {
                        tabPress: (event) => {
                            targets.push(event.target);
                            event.preventDefault();
                        },
                    },
                }}
            />,
        );
        await userEvent.click(await findTab("Second"));
        expect(targets).toEqual([expect.stringMatching(/^Second-/)]);
        expectSelectedTab("First");
        expect(screen.getByText("First Content")).toBeVisible();
    });

    it("passes the custom tab bar to a custom header", async () => {
        const header = ({ viewSwitcher }: TabHeaderProps): ReactNode => (
            <GtkBox name="custom-header">{viewSwitcher}</GtkBox>
        );
        await render(<ViewsApp navigator={{ screenOptions: { header } }} />);
        const bar = getAncestor(await findTab("Table view"), Gtk.Box);
        expect(bar.getParent()).toHaveObjectProperty("name", "custom-header");
    });
});
