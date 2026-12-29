import * as Adw from "@gtkx/gi/adw";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwTabBar, AdwTabOverview, AdwTabPage, AdwTabView } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkDrawingArea, GtkGestureDrag, GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "./criticals.js";

describe("pointer motion over widgets whose own motion handling needs a real event", () => {
    it("hovers a button inside a scrolled window without GTK criticals", async () => {
        const criticals = await collectCriticals(async () => {
            await render(
                <GtkScrolledWindow minContentHeight={100} minContentWidth={100}>
                    <GtkButton label="Inside" />
                </GtkScrolledWindow>,
            );

            await userEvent.hover(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Inside" }));
        });

        expect(criticals).toEqual([]);
    });

    it("drags inside a scrolled window without GTK criticals", async () => {
        const onDragUpdate = vi.fn();

        const criticals = await collectCriticals(async () => {
            await render(
                <GtkScrolledWindow minContentHeight={100} minContentWidth={100}>
                    <GtkDrawingArea
                        name="pad"
                        contentWidth={80}
                        contentHeight={80}
                        controllers={<GtkGestureDrag onDragUpdate={onDragUpdate} />}
                    />
                </GtkScrolledWindow>,
            );

            await userEvent.drag(screen.getByName("pad"), 20, 10);
        });

        expect(criticals).toEqual([]);
        expect(onDragUpdate).toHaveBeenLastCalledWith(20, 10, expect.anything());
    });

    it("hovers a tab bar tab and an overview thumbnail without GTK criticals", async () => {
        const overview = createRef<Adw.TabOverview>();

        const TabbedPages = () => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <AdwTabOverview ref={overview} view={view}>
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <AdwTabBar view={view} autohide={false} />
                        <AdwTabView ref={setView}>
                            <AdwTabPage title="First">
                                <GtkLabel>First page</GtkLabel>
                            </AdwTabPage>
                            <AdwTabPage title="Second">
                                <GtkLabel>Second page</GtkLabel>
                            </AdwTabPage>
                        </AdwTabView>
                    </GtkBox>
                </AdwTabOverview>
            );
        };

        const criticals = await collectCriticals(async () => {
            await render(<TabbedPages />);
            const tab = await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Second" });
            await userEvent.hover(tab);
            overview.current?.setOpen(true);
            const title = (await screen.findAllByText("Second")).find((widget) => !widget.isAncestor(tab));

            if (overview.current === null || title === undefined) {
                throw new Error("expected an open overview with a thumbnail title");
            }

            const [, point] = title.computePoint(overview.current, new Graphene.Point({ x: 1, y: 1 }));
            await userEvent.hover(overview.current, { x: point.x, y: point.y });
        });

        expect(criticals).toEqual([]);
    });

    it("hovers a web view without GTK criticals", async () => {
        const criticals = await collectCriticals(async () => {
            await render(<WebKitWebView name="page" />);
            await userEvent.hover(screen.getByName("page"));
        });

        expect(criticals).toEqual([]);
    });
});
