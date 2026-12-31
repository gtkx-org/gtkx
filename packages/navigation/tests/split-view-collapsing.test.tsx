/// <reference types="@gtkx/react/env" />
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwBreakpoint, AdwWindow } from "@gtkx/jsx/adw";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import {
    buildCollapsedStateSplit,
    buildSidebarSplit,
    buildSplit,
    clickButton,
    expectHidden,
    expectVisible,
    pressKeys,
    renderSplit,
} from "./helpers/split-view-fixtures.js";

const queryBackButton = (): Gtk.Widget | null => screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" });

describe("split view - collapsing", () => {
    it("shows only the sidebar until a list is selected", async () => {
        await renderSplit({ navigator: { collapsed: true } });
        await screen.findByText("Lists Content");
        expectHidden("Nothing Selected");
        await clickButton("Open personal");
        await screen.findByText("Tasks personal");
        expectHidden("Lists Content");
        expectHidden("Nothing Selected");
    });

    it("returns to the sidebar with one Back press at the content root", async () => {
        await renderSplit({ navigator: { collapsed: true } });
        await clickButton("Open personal");
        await screen.findByText("Tasks personal");
        await clickButton("Back");
        expectHidden("Nothing Selected");
        await screen.findByText("Lists Content");

        await waitFor(() => {
            expectHidden("Tasks personal");
        });

        expectHidden("Nothing Selected");
        expect(queryBackButton()).toBeNull();
    });

    it("returns to the sidebar when Escape is pressed at the content root", async () => {
        await renderSplit({ navigator: { collapsed: true } });
        await clickButton("Open personal");
        await pressKeys("Tasks personal", "{Escape}");
        await screen.findByText("Lists Content");

        await waitFor(() => {
            expectHidden("Tasks personal");
        });

        expectHidden("Nothing Selected");
    });

    it("pops the detail with the first Back press and the content pane with the second", async () => {
        await renderSplit({ navigator: { collapsed: true } });
        await clickButton("Open personal");
        await clickButton("Open task");
        await screen.findByText("Task 7");
        await clickButton("Back");
        await screen.findByText("Tasks personal");
        expectHidden("Lists Content");
        await clickButton("Back");
        await screen.findByText("Lists Content");

        await waitFor(() => {
            expectHidden("Tasks personal");
        });
    });

    it("pops only the detail when Escape is pressed at a pushed detail", async () => {
        await renderSplit({ navigator: { collapsed: true } });
        await clickButton("Open personal");
        await clickButton("Open task");
        await pressKeys("Task 7", "{Escape}");
        await screen.findByText("Tasks personal");
        expectHidden("Lists Content");
        expectHidden("Task 7");
    });

    it("keeps the detail page when Escape is pressed with popOnEscape disabled", async () => {
        await renderSplit({ navigator: { collapsed: true, popOnEscape: false } });
        await clickButton("Open personal");
        await clickButton("Open task");
        await pressKeys("Task 7", "{Escape}");

        await waitFor(() => {
            expectVisible("Task 7");
        });

        expectHidden("Tasks personal");
        expectHidden("Lists Content");
    });

    it("keeps the open detail when the navigator collapses at runtime", async () => {
        const { rerender } = await renderSplit();
        await clickButton("Open personal");
        await clickButton("Open task");
        await screen.findByText("Task 7");
        await rerender(buildSplit({ navigator: { collapsed: true } }));
        await screen.findByText("Task 7");

        await waitFor(() => {
            expectHidden("Lists Content");
        });
    });

    it("shows both panes with the stack intact when the navigator uncollapses", async () => {
        const { rerender } = await renderSplit({ navigator: { collapsed: true } });
        await clickButton("Open personal");
        await clickButton("Open task");
        await screen.findByText("Task 7");
        await rerender(buildSplit());
        await screen.findByText("Lists Content");
        expectVisible("Task 7");
        await clickButton("Back");
        await screen.findByText("Tasks personal");
        expectVisible("Lists Content");
    });

    it("tells its screens whether the collapse condition holds", async () => {
        const { rerender } = await render(
            buildCollapsedStateSplit({ initialRouteName: "Tasks", collapseCondition: "max-width: 1px" }),
        );

        await screen.findByText("Sidebar expanded");
        expectVisible("Content expanded");

        await rerender(
            buildCollapsedStateSplit({ initialRouteName: "Tasks", collapseCondition: "max-width: 10000px" }),
        );

        await screen.findByText("Content collapsed");
        await clickButton("Back");
        await screen.findByText("Sidebar collapsed");
        await rerender(buildCollapsedStateSplit({ initialRouteName: "Tasks", collapseCondition: "max-width: 1px" }));
        await screen.findByText("Sidebar expanded");
    });

    it("tells its screens when the collapsed prop changes", async () => {
        const { rerender } = await render(buildCollapsedStateSplit({ collapsed: true }));
        await screen.findByText("Sidebar collapsed");
        await rerender(buildCollapsedStateSplit({ collapsed: false }));

        await waitFor(() => {
            expectVisible("Sidebar expanded");
        });
    });
});

describe("split view - collapsing in a window with a breakpoint", () => {
    it("moves the focus out of the hidden sidebar", async () => {
        const window = createRef<Adw.Window>();
        const condition = "max-width: 500sp";

        await render(
            <AdwWindow
                ref={window}
                defaultWidth={760}
                widthRequest={300}
                heightRequest={200}
                breakpoints={<AdwBreakpoint condition={Adw.BreakpointCondition.parse(condition)} />}
            >
                {buildSplit({ navigator: { collapseCondition: condition, initialRouteName: "Draft" } })}
            </AdwWindow>,
        );

        const sidebar = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Open personal" });
        await act(() => sidebar.grabFocus());
        expect(sidebar).toHaveFocus();
        await act(() => window.current?.setDefaultSize(340, 500));

        await waitFor(() => {
            expectHidden("Lists Content");
            expect(window.current?.getFocus()).toBeVisible();
        });
    });
});

describe.skipIf(future.v3KeptSplitViewContent)("split view - widening after Back", () => {
    it("collapses while its collapse condition holds and widens to the placeholder without reselecting a row", async () => {
        const { rerender } = await render(buildSidebarSplit("max-width: 1px"));
        await screen.findByText("Tasks personal");
        expectVisible("Personal");
        await rerender(buildSidebarSplit("max-width: 10000px"));

        await waitFor(() => {
            expectHidden("Personal");
            expectVisible("Tasks personal");
        });

        await clickButton("Back");
        await screen.findByText("Personal");

        await waitFor(() => {
            expectHidden("Tasks personal");
        });

        await rerender(buildSidebarSplit("max-width: 1px"));

        await waitFor(() => {
            expectVisible("Nothing Selected");
        });

        expectHidden("Tasks personal");
        expectHidden("Tasks work");
    });
});
