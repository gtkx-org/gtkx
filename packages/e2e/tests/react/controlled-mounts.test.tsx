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
import { GtkBox, GtkButton, GtkLabel, GtkSearchBar, GtkSearchEntry, GtkStack, GtkStackPage } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render, waitFor } from "@gtkx/testing";
import { createRef, useEffect, useReducer } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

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
const searchRef = createRef<Gtk.SearchEntry>();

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
].filter(({ name }) => future.v3UseGlitter || name !== "AdwOverlaySplitView showSidebar");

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

function mountCase<W extends Gtk.Widget>(entry: TypedCase<W>): MountCase {
    return entry as MountCase;
}

const hasFocus = (widget: Gtk.Widget | null): boolean =>
    widget !== null && widget.getRoot()?.getFocus()?.isAncestor(widget) === true;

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

const OpeningSidebar = ({ ref }: { ref: Ref<Adw.OverlaySplitView> }): ReactNode => {
    const [isShown, show] = useReducer(() => true, false);
    useEffect(show, [show]);

    return (
        <AdwOverlaySplitView ref={ref} showSidebar={isShown} sidebar={<GtkLabel label="Sidebar" />}>
            <GtkLabel label="Content" />
        </AdwOverlaySplitView>
    );
};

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

    it.each(MOUNT_CASES)("has the rendered $name when its ref is set", async ({ view, read, rendered }) => {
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

    it("opens a sidebar that an effect shows without logging criticals", async () => {
        const viewRef = createRef<Adw.OverlaySplitView>();

        const criticals = await collectCriticals(async () => {
            await open(<OpeningSidebar ref={viewRef} />);

            await waitFor(() => {
                expect(viewRef.current?.getProgress()).toBe(1);
            });
        });

        expect(criticals).toEqual([]);
    });

    it("focuses the entry of a search bar that is open", async () => {
        await open(
            <GtkSearchBar searchModeEnabled>
                <GtkSearchEntry ref={searchRef} />
            </GtkSearchBar>,
        );

        expect(hasFocus(searchRef.current)).toBe(true);
    });
});

describe("an open search bar mounted beside the entry it is given", () => {
    const view = (entry: Gtk.SearchEntry | null) => (
        <GtkBox>
            <GtkButton label="Other" />
            <GtkSearchEntry ref={searchRef} />
            {entry && (
                <GtkSearchBar searchModeEnabled entry={entry}>
                    <GtkLabel label="Filters" />
                </GtkSearchBar>
            )}
        </GtkBox>
    );

    it("focuses that entry", async () => {
        const { rerender } = await render(view(null));
        expect(hasFocus(searchRef.current)).toBe(false);
        await rerender(view(searchRef.current));
        expect(hasFocus(searchRef.current)).toBe(true);
    });
});
