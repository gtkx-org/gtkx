import type { ReactNode, Ref } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBottomSheet,
    AdwNavigationPage,
    AdwNavigationSplitView,
    AdwOverlaySplitView,
    AdwViewStack,
    AdwViewStackPage,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkLabel, GtkSearchBar, GtkSearchEntry, GtkStack, GtkStackPage } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";

type MountCase = {
    name: string;
    view: (ref: (widget: Gtk.Widget | null) => void) => ReactNode;
    read: (widget: Gtk.Widget) => unknown;
    rendered: unknown;
    isAtRest: (widget: Gtk.Widget) => boolean;
};

type TypedCase<W extends Gtk.Widget> = {
    name: string;
    view: (ref: Ref<W>) => ReactNode;
    read: (widget: W) => unknown;
    rendered: unknown;
    isAtRest: (widget: W) => boolean;
};

const SAMPLED_FRAMES = 6;
const ANIMATED = { areAnimationsEnabled: true };
const mountCase = <W extends Gtk.Widget>(entry: TypedCase<W>): MountCase => entry as MountCase;

const MOUNT_CASES = [
    mountCase<Adw.BottomSheet>({
        name: "AdwBottomSheet open",
        view: (ref) => (
            <AdwBottomSheet ref={ref} open onNotifyOpen={() => undefined} sheet={<GtkLabel label="Sheet" />}>
                <GtkLabel label="Content" />
            </AdwBottomSheet>
        ),
        read: (sheet) => sheet.getOpen(),
        rendered: true,
        isAtRest: (sheet) => sheet.getProgress() === 1,
    }),
    mountCase<Adw.OverlaySplitView>({
        name: "AdwOverlaySplitView showSidebar",
        view: (ref) => (
            <AdwOverlaySplitView ref={ref} showSidebar={false} sidebar={<GtkLabel label="Sidebar" />}>
                <GtkLabel label="Content" />
            </AdwOverlaySplitView>
        ),
        read: (view) => view.getShowSidebar(),
        rendered: false,
        isAtRest: (view) => view.getProgress() === 0,
    }),
    mountCase<Adw.NavigationSplitView>({
        name: "AdwNavigationSplitView showContent",
        view: (ref) => (
            <AdwNavigationSplitView
                ref={ref}
                collapsed
                showContent
                sidebar={
                    <AdwNavigationPage title="Sidebar">
                        <GtkLabel label="Sidebar" />
                    </AdwNavigationPage>
                }
            >
                <AdwNavigationPage title="Content">
                    <GtkLabel label="Content" />
                </AdwNavigationPage>
            </AdwNavigationSplitView>
        ),
        read: (view) => view.getShowContent(),
        rendered: true,
        isAtRest: (view) => view.getContent()?.getMapped() === true && view.getSidebar()?.getMapped() === false,
    }),
    mountCase<Gtk.Stack>({
        name: "GtkStack visibleChildName",
        view: (ref) => (
            <GtkStack
                ref={ref}
                visibleChildName="second"
                transitionType={Gtk.StackTransitionType.SLIDE_LEFT}
                transitionDuration={1000}
            >
                <GtkStackPage name="first">
                    <GtkLabel label="First" />
                </GtkStackPage>
                <GtkStackPage name="second">
                    <GtkLabel label="Second" />
                </GtkStackPage>
            </GtkStack>
        ),
        read: (stack) => stack.getVisibleChildName(),
        rendered: "second",
        isAtRest: (stack) => !stack.getTransitionRunning(),
    }),
    mountCase<Adw.ViewStack>({
        name: "AdwViewStack visibleChildName",
        view: (ref) => (
            <AdwViewStack ref={ref} visibleChildName="second" enableTransitions transitionDuration={1000}>
                <AdwViewStackPage name="first">
                    <GtkLabel label="First" />
                </AdwViewStackPage>
                <AdwViewStackPage name="second">
                    <GtkLabel label="Second" />
                </AdwViewStackPage>
            </AdwViewStack>
        ),
        read: (stack) => stack.getVisibleChildName(),
        rendered: "second",
        isAtRest: (stack) => !stack.getTransitionRunning(),
    }),
    mountCase<Gtk.SearchBar>({
        name: "GtkSearchBar searchModeEnabled",
        view: (ref) => (
            <GtkSearchBar ref={ref} searchModeEnabled>
                <GtkSearchEntry />
            </GtkSearchBar>
        ),
        read: (bar) => bar.getSearchMode(),
        rendered: true,
        isAtRest: (bar) => {
            const revealer = bar.getFirstChild();

            return revealer instanceof Gtk.Revealer && revealer.getChildRevealed();
        },
    }),
];

const OPENINGS: { place: string; open: (view: ReactNode) => Promise<void> }[] = [
    {
        place: "in the first render of its window",
        open: async (view) => {
            await render(
                <AdwWindow defaultWidth={600} defaultHeight={400} visible>
                    {view}
                </AdwWindow>,
                { ...ANIMATED, container: rootElement },
            );
        },
    },
    {
        place: "in a window on screen",
        open: async (view) => {
            const window = (child: ReactNode) => (
                <AdwWindow defaultWidth={600} defaultHeight={400} visible>
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>{child}</GtkBox>
                </AdwWindow>
            );

            const { rerender } = await render(window(null), { ...ANIMATED, container: rootElement });
            await rerender(window(view));
        },
    },
];

const sampleFrames = <V,>(widget: Gtk.Widget, sample: () => V): Promise<V[]> =>
    new Promise((resolve) => {
        const samples: V[] = [];

        widget.addTickCallback(() => {
            samples.push(sample());

            if (samples.length < SAMPLED_FRAMES) {
                return true;
            }

            resolve(samples);

            return false;
        });
    });

describe.each(OPENINGS)("a view mounted $place", ({ open }) => {
    it.each(MOUNT_CASES)("shows the rendered $name from its first frame", async ({ view, isAtRest }) => {
        const sampled = Promise.withResolvers<boolean[]>();

        const watch = (widget: Gtk.Widget | null): void => {
            if (widget !== null) {
                void sampleFrames(widget, () => isAtRest(widget)).then(sampled.resolve);
            }
        };

        await open(view(watch));
        expect(await sampled.promise).toEqual(Array.from({ length: SAMPLED_FRAMES }, () => true));
    });

    it.each(MOUNT_CASES)("holds the rendered $name when its ref is set", async ({ view, read, rendered }) => {
        const values = vi.fn();

        await open(
            view((widget) => {
                if (widget !== null) {
                    values(read(widget));
                }
            }),
        );

        expect(values.mock.calls).toEqual([[rendered]]);
    });
});
