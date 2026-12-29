import type { NavigationState, PartialState } from "@react-navigation/core";
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import {
    createNavigationContainerRef,
    createStackNavigator,
    type InitialState,
    NavigationContainer,
    type NavigationContainerRefWithCurrent,
    type TabViewNavigationState,
    useRootNavigationState,
} from "@gtkx/navigation";
import { act, render, screen } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
    clickButton,
    type DocumentParams,
    Documents,
    DocumentScreen,
    DocumentsApp,
    focusedTitle,
    pageTitles,
    getTabView,
} from "./helpers/tab-view-fixtures.js";

type WindowParams = { Files: undefined };

const restoredState: PartialState<TabViewNavigationState<DocumentParams>> = {
    routes: [
        { key: "parent", name: "Document", params: { title: "Parent" } },
        { key: "pinned", name: "Document", params: { title: "Pinned" } },
        { key: "child", name: "Document", params: { title: "Child" } },
    ],
    index: 1,
    pinnedKeys: ["pinned"],
    parents: { child: "parent" },
};

const Window = createStackNavigator<WindowParams>();

const Files = (): ReactNode => (
    <Documents.Navigator>
        <Documents.Screen
            name="Document"
            component={DocumentScreen}
            options={({ route }) => ({ title: route.params.title })}
        />
    </Documents.Navigator>
);

const filesState = (title: string): InitialState => ({
    routes: [
        {
            name: "Files",
            state: {
                routes: [
                    { name: "Document", params: { title: "Loose" } },
                    { key: title, name: "Document", params: { title } },
                    { key: "child", name: "Document", params: { title: "Child" } },
                ],
                pinnedKeys: [title],
                parents: { child: title },
            },
        },
    ],
});

const PinnedKeys = ({
    navigationRef,
}: {
    navigationRef: NavigationContainerRefWithCurrent<WindowParams>;
}): ReactNode => {
    const pinned = useRootNavigationState(navigationRef, (state) => state.routes[0]?.state?.pinnedKeys);

    return <GtkLabel label={`Pinned: ${pinned?.join() ?? "none"}`} />;
};

describe("tab view navigator state", () => {
    it("starts with pinned tabs and reads them inside the state of the container", async () => {
        const ref = createNavigationContainerRef<WindowParams>();
        const saved: (string[] | undefined)[] = [];

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <PinnedKeys navigationRef={ref} />
                <NavigationContainer
                    ref={ref}
                    initialState={filesState("Kept")}
                    onStateChange={(state) => saved.push(state?.routes[0]?.state?.pinnedKeys)}
                >
                    <Window.Navigator>
                        <Window.Screen name="Files" component={Files} />
                    </Window.Navigator>
                </NavigationContainer>
            </GtkBox>,
        );

        await screen.findByText("Pinned: Kept");
        expect(pageTitles(getTabView("Loose content"))).toEqual(["Kept", "Loose", "Child"]);
        expect(ref.getRootState()?.routes[0]?.state?.parents).toEqual({ child: "Kept" });
        await act(() => ref.resetRoot(filesState("Reset")));
        await screen.findByText("Pinned: Reset");
        expect(pageTitles(getTabView("Loose content"))).toEqual(["Reset", "Loose", "Child"]);
        expect(saved.at(-1)).toEqual(["Reset"]);
    });

    it("restores pinned tabs, parents and the selection from an initial state", async () => {
        const states: (NavigationState | undefined)[] = [];
        await render(<DocumentsApp initialState={restoredState} onStateChange={(state) => states.push(state)} />);
        await screen.findByText("Pinned content");
        const view = getTabView("Pinned content");
        expect(pageTitles(view)).toEqual(["Pinned", "Parent", "Child"]);
        expect(view.getNthPage(0).getPinned()).toBe(true);
        expect(view.getSelectedPage()?.getTitle()).toBe("Pinned");

        await act(() => {
            view.setSelectedPage(view.getNthPage(2));
        });

        await clickButton("Close Child");
        expect(pageTitles(view)).toEqual(["Pinned", "Parent"]);
        expect(view.getSelectedPage()?.getTitle()).toBe("Parent");
        expect(focusedTitle(states.at(-1))).toBe("Parent");
    });

    it("starts over when the screen's navigation key changes", async () => {
        const Keyed = (): ReactNode => {
            const [key, setKey] = useState("first");

            return (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkButton label="Change key" onClicked={() => setKey("second")} />
                    <DocumentsApp navigationKey={key} />
                </GtkBox>
            );
        };

        await render(<Keyed />);
        await screen.findByText("First content");
        const view = getTabView("First content");
        await clickButton("Open sibling of First");
        await screen.findByText("First sibling content");
        await clickButton("Change key");
        await screen.findByText("First content");
        expect(pageTitles(view)).toEqual(["First"]);
        expect(view.getSelectedPage()?.getTitle()).toBe("First");
    });
});
