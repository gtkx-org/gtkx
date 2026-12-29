import * as Gtk from "@gtkx/gi/gtk";
import { NavigationContainer } from "@gtkx/navigation";
import { render, screen, waitFor } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";
import { HeaderSwitch } from "./helpers/header-switch.js";
import {
    clickButton,
    expectHidden,
    expectVisible,
    pressKeys,
    renderSplit,
    Split,
    splitView,
} from "./helpers/split-view-fixtures.js";

describe("split view - layout", () => {
    it("shows the sidebar beside the placeholder before a content route opens", async () => {
        await renderSplit();
        await screen.findByText("Lists Content");
        expectVisible("Nothing Selected");
        expect(splitView()).toHaveObjectProperty("collapsed", false);
        expect(splitView()).toHaveObjectProperty("show-content", false);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Close" })).toBeVisible();
    });

    it("swaps the placeholder for the content route and keeps the sidebar", async () => {
        await renderSplit();
        await screen.findByText("Nothing Selected");
        await clickButton("Open personal");
        await screen.findByText("Tasks personal");
        expectHidden("Nothing Selected");
        expectVisible("Lists Content");
        expect(splitView()).toHaveObjectProperty("show-content", true);
    });

    it("brings the placeholder back once the content stack empties", async () => {
        await renderSplit();
        await clickButton("Open personal");
        await screen.findByText("Tasks personal");
        await clickButton("Go back");
        await screen.findByText("Nothing Selected");
        expectHidden("Tasks personal");
        expectVisible("Lists Content");
        expect(splitView()).toHaveObjectProperty("show-content", false);
    });

    it("places the sidebar at the start by default", async () => {
        await renderSplit();
        await screen.findByText("Lists Content");
        expect(splitView()).toHaveObjectProperty("sidebar-position", Gtk.PackType.START);
    });

    it("places the sidebar at the end when sidebarPosition is end", async () => {
        await renderSplit({ navigator: { sidebarPosition: "end" } });
        await screen.findByText("Lists Content");
        expectVisible("Nothing Selected");
        expect(splitView()).toHaveObjectProperty("sidebar-position", Gtk.PackType.END);
    });

    it("forwards the sidebar width bounds and fraction to the widget", async () => {
        await renderSplit({ navigator: { maxSidebarWidth: 320, minSidebarWidth: 180, sidebarWidthFraction: 0.35 } });
        await screen.findByText("Lists Content");
        expect(splitView()).toHaveObjectProperty("min-sidebar-width", 180);
        expect(splitView()).toHaveObjectProperty("max-sidebar-width", 320);
        expect(splitView()).toHaveObjectProperty("sidebar-width-fraction", 0.35);
    });

    it("leaves the content pane empty when the navigator has no placeholder", async () => {
        await renderSplit({ navigator: { contentPlaceholder: undefined } });
        await screen.findByText("Lists Content");
        expectHidden("Nothing Selected");
        await clickButton("Open personal");
        await screen.findByText("Tasks personal");
        await clickButton("Go back");

        await waitFor(() => {
            expect(screen.queryByText("Tasks personal")).toBeNull();
        });

        expectVisible("Lists Content");
    });

    it("pins the sidebar beside the content when initialRouteName opens a content route", async () => {
        await renderSplit({ navigator: { initialRouteName: "Draft" } });
        await screen.findByText("Draft Content");
        expectVisible("Lists Content");
        expectHidden("Nothing Selected");
        expect(splitView()).toHaveObjectProperty("show-content", true);
    });

    it.each(["Lists", "Draft"])("keeps the %s screen mounted when it hides and shows its header", async (name) => {
        const onMount = vi.fn();

        await render(
            <NavigationContainer>
                <Split.Navigator initialRouteName="Draft">
                    <Split.Screen name="Lists">
                        {() => (name === "Lists" ? <HeaderSwitch onMount={onMount} /> : null)}
                    </Split.Screen>
                    <Split.Screen name="Draft">
                        {() => (name === "Draft" ? <HeaderSwitch onMount={onMount} /> : null)}
                    </Split.Screen>
                </Split.Navigator>
            </NavigationContainer>,
        );

        expectVisible(name);
        await clickButton("Hide header");
        expectHidden(name);
        await clickButton("Show header");
        expectVisible(name);
        expect(onMount).toHaveBeenCalledTimes(1);
    });

    it("shows one pane at a time when collapsed", async () => {
        await renderSplit({ navigator: { collapsed: true } });
        await screen.findByText("Lists Content");
        expectHidden("Nothing Selected");
        expect(splitView()).toHaveObjectProperty("collapsed", true);
        await clickButton("Open personal");
        await screen.findByText("Tasks personal");
        expectHidden("Lists Content");
    });

    it("puts an empty content pane back when the widget reveals it on its own", async () => {
        await renderSplit({ navigator: { collapsed: true, sidebarPosition: "end" } });
        await screen.findByText("Lists Content");
        await pressKeys("Lists Content", "{Escape}");

        await waitFor(() => {
            expect(splitView()).toHaveObjectProperty("showContent", false);
        });

        expectVisible("Lists Content");
    });
});
