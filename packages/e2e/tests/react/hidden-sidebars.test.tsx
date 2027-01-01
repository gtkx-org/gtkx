import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBreakpoint,
    AdwNavigationPage,
    AdwNavigationSplitView,
    AdwOverlaySplitView,
    AdwSidebar,
    AdwSidebarItem,
    AdwSidebarSection,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { frames } from "../helpers/frames.js";

const splitViewRef = createRef<Adw.NavigationSplitView>();

const mail = (
    <AdwWindow
        defaultWidth={360}
        defaultHeight={500}
        widthRequest={360}
        heightRequest={294}
        breakpoints={
            <AdwBreakpoint
                condition={Adw.BreakpointCondition.parse("max-width: 500sp")}
                onApply={() => {
                    splitViewRef.current?.setCollapsed(true);
                }}
            />
        }
    >
        <AdwNavigationSplitView
            ref={splitViewRef}
            showContent
            sidebar={
                <AdwNavigationPage title="Mail">
                    <AdwSidebar>
                        <AdwSidebarSection>
                            <AdwSidebarItem title="Inbox" />
                        </AdwSidebarSection>
                    </AdwSidebar>
                </AdwNavigationPage>
            }
        >
            <AdwNavigationPage title="Inbox">
                <GtkLabel label="No messages" />
            </AdwNavigationPage>
        </AdwNavigationSplitView>
    </AdwWindow>
);

describe.runIf(future.v3UseGlitter)("a hidden sidebar", () => {
    it("lets the main loop rest in a window that opens narrow", async () => {
        await render(mail);
        const onRest = vi.fn(() => false);
        GLib.idleAdd(GLib.PRIORITY_LOW, onRest);

        await waitFor(() => {
            expect(onRest).toHaveBeenCalled();
        });
    });

    it("logs nothing when the content leaves it too little room", async () => {
        const view = (widthRequest: number): ReactNode => (
            <AdwOverlaySplitView
                showSidebar={false}
                sidebar={
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <GtkLabel label="Select text and choose Add Comment" wrap widthChars={20} />
                    </GtkBox>
                }
                widthRequest={440}
                halign={Gtk.Align.CENTER}
            >
                <GtkLabel label="Content" widthRequest={widthRequest} />
            </AdwOverlaySplitView>
        );

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(view(100));
            await rerender(view(400));
            await frames(screen.getByText("Content"), 3);
        });

        expect(criticals).toEqual([]);
    });
});
