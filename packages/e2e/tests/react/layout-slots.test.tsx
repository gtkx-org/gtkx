import type { ReactElement, ReactNode, Ref } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwLayout,
    AdwLayoutSlot,
    AdwMultiLayoutView,
    type AdwMultiLayoutViewProps,
    AdwNavigationPage,
    AdwNavigationView,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkEntry, GtkExpander, GtkLabel, GtkScrolledWindow, GtkWindow } from "@gtkx/jsx/gtk";
import { createPortal } from "@gtkx/react";
import { act, render, screen } from "@gtkx/testing";
import { Component, createRef, useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type ViewProps = Pick<AdwMultiLayoutViewProps, "layoutName" | "onNotifyLayoutName"> & {
    mainSlot?: ReactNode;
    pane?: ReactNode;
    paneSlot?: ReactNode;
};

const PANE = <AdwLayoutSlot id="pane" />;
const DETAILS = <GtkLabel label="Details" />;

const View = ({ pane, paneSlot = DETAILS, mainSlot = <GtkLabel label="Main" />, ...props }: ViewProps) => (
    <AdwMultiLayoutView layoutName="wide" {...props} mainSlot={mainSlot} paneSlot={paneSlot}>
        <AdwLayout name="wide">
            <GtkBox>
                <AdwLayoutSlot id="main" />
                {pane}
            </GtkBox>
        </AdwLayout>
        <AdwLayout name="narrow">
            <GtkBox>
                <AdwLayoutSlot id="pane" />
                <AdwLayoutSlot id="main" />
            </GtkBox>
        </AdwLayout>
    </AdwMultiLayoutView>
);

const Rejecting = ({ isBroken }: { isBroken: boolean }): null => {
    useLayoutEffect(() => {
        if (isBroken) {
            throw new Error("The pane cannot be shown");
        }
    });

    return null;
};

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const collect = async (): Promise<void> => {
    if (globalThis.gc === undefined) {
        throw new Error("Layout slot tests require --expose-gc");
    }

    for (let round = 0; round < 6; round++) {
        await settle();
        globalThis.gc();
        await settle();
    }
};

const inBoundary = (isBroken: boolean): ReactElement => (
    <Boundary>
        {PANE}
        <Rejecting isBroken={isBroken} />
    </Boundary>
);

const inNavigation = (navigation: Ref<Adw.NavigationView>, hasPane = true): ReactElement => (
    <AdwNavigationView ref={navigation} animateTransitions={false}>
        {hasPane && (
            <AdwNavigationPage title="Pane" tag="pane">
                {PANE}
            </AdwNavigationPage>
        )}
        <AdwNavigationPage title="List" tag="list" />
    </AdwNavigationView>
);

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
    override state = { hasFailed: false };

    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override render(): ReactNode {
        return this.state.hasFailed ? null : this.props.children;
    }
}

describe("render - AdwLayoutSlot", () => {
    it.each<[string, ReactNode, ReactNode]>([
        ["is added", null, PANE],
        ["is added in a container", null, <GtkBox key="box">{PANE}</GtkBox>],
        ["moves into another container", PANE, <GtkBox key="box">{PANE}</GtkBox>],
        ["moves out of its container", <GtkBox key="box">{PANE}</GtkBox>, PANE],
        ["is replaced", <AdwLayoutSlot key="old" id="pane" />, <AdwLayoutSlot key="new" id="pane" />],
    ])("shows the child of a slot that %s while its layout is shown", async (_how, before, after) => {
        const { rerender } = await render(<View pane={before} />);
        await rerender(<View pane={after} />);
        expect(screen.getByText("Details")).toBeRooted();
        expect(screen.getByText("Main")).toBeRooted();
    });

    it("shows the child of a slot that is removed and added again", async () => {
        const { rerender } = await render(<View pane={PANE} />);
        await rerender(<View />);
        expect(screen.queryByText("Details")).toBeNull();
        await collect();
        await rerender(<View pane={PANE} />);
        expect(screen.getByText("Details")).toBeRooted();
    });

    it("shows a child that arrives after the slot added for it", async () => {
        const { rerender } = await render(<View paneSlot={null} />);
        await rerender(<View pane={PANE} paneSlot={null} />);
        await rerender(<View pane={PANE} />);
        expect(screen.getByText("Details")).toBeRooted();
    });

    it("shows the child of an added slot before layout effects run", async () => {
        const rooted: boolean[] = [];
        const label = createRef<Gtk.Label>();

        const Pane = () => {
            useLayoutEffect(() => {
                rooted.push(label.current?.getRoot() !== null);
            }, []);

            return PANE;
        };

        const details = <GtkLabel ref={label} label="Details" />;
        const { rerender } = await render(<View paneSlot={details} />);
        await rerender(<View pane={<Pane />} paneSlot={details} />);
        expect(rooted).toEqual([true]);
    });

    it("shows the child of a slot that GTK puts on screen between renders", async () => {
        const expander = createRef<Gtk.Expander>();
        await render(<View pane={<GtkExpander ref={expander}>{PANE}</GtkExpander>} />);
        expect(screen.queryByText("Details")).toBeNull();

        for (const isExpanded of [true, false, true]) {
            await act(() => {
                expander.current?.setExpanded(isExpanded);
            });
        }

        expect(screen.getByText("Details")).toBeRooted();
    });

    it("shows the child of a slot whose navigation page comes back", async () => {
        const navigation = createRef<Adw.NavigationView>();
        const { rerender } = await render(<View pane={inNavigation(navigation)} />);

        await act(() => {
            navigation.current?.replaceWithTags(["list"]);
        });

        await rerender(<View pane={inNavigation(navigation)} paneSlot={<GtkLabel label="More" />} />);
        expect(screen.queryByText("More")).toBeNull();

        await act(() => {
            navigation.current?.pushByTag("pane");
        });

        expect(screen.getByText("More")).toBeRooted();
    });

    it("shows another layout without a warning after a slot is removed with its closed navigation page", async () => {
        const navigation = createRef<Adw.NavigationView>();

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<View pane={inNavigation(navigation)} />);

            await act(() => {
                navigation.current?.replaceWithTags(["list"]);
            });

            await rerender(<View pane={inNavigation(navigation, false)} />);
            await collect();
            await rerender(<View pane={inNavigation(navigation, false)} layoutName="narrow" />);
        });

        expect(criticals).toEqual([]);
        expect(screen.getByText("Details")).toBeRooted();
    });

    it("keeps the focus, the cursor and the scroll position of the other slots", async () => {
        const entry = createRef<Gtk.Entry>();
        const scrolled = createRef<Gtk.ScrolledWindow>();
        const onNotifyLayoutName = vi.fn<() => void>();

        const view = (pane: ReactNode) => (
            <View
                pane={pane}
                onNotifyLayoutName={onNotifyLayoutName}
                mainSlot={
                    <GtkScrolledWindow ref={scrolled} hexpand vexpand>
                        <GtkBox heightRequest={4000}>
                            <GtkEntry ref={entry} text="Subject" valign={Gtk.Align.START} />
                        </GtkBox>
                    </GtkScrolledWindow>
                }
            />
        );

        const { rerender } = await render(view(null));

        await act(() => {
            entry.current?.grabFocus();
            entry.current?.setPosition(2);
        });

        await vi.waitFor(() => {
            scrolled.current?.getVadjustment().setValue(500);
            expect(scrolled.current?.getVadjustment().getValue()).toBe(500);
        });

        onNotifyLayoutName.mockClear();
        const position = (): unknown[] => [entry.current?.getPosition(), scrolled.current?.getVadjustment().getValue()];
        const before = position();

        for (const pane of [PANE, null, PANE]) {
            await rerender(view(pane));
            expect(entry.current).toHaveFocus();
            expect(position()).toEqual(before);
        }

        expect(screen.getByText("Details")).toBeRooted();
        expect(onNotifyLayoutName).not.toHaveBeenCalled();
    });

    describe.each<[string, ReactNode, ReactNode]>([
        ["is removed", PANE, null],
        ["leaves with its container", <GtkBox key="box">{PANE}</GtkBox>, null],
        ["moves", <GtkBox key="box">{PANE}</GtkBox>, <GtkBox key="other">{PANE}</GtkBox>],
        ["leaves after an error in its commit", inBoundary(false), inBoundary(true)],
    ])("after a slot %s", (_how, before, after) => {
        it.each<[string, ReactElement]>([
            ["changes the child", <View key="view" pane={after} paneSlot={<GtkLabel label="More" />} />],
            ["replaces the child", <View key="view" pane={after} paneSlot={<GtkLabel key="more" label="More" />} />],
            ["removes the child", <View key="view" pane={after} paneSlot={null} />],
            ["shows another layout", <View key="view" pane={after} layoutName="narrow" />],
            ["shows the slot again", <View key="view" pane={<GtkBox key="again">{PANE}</GtkBox>} />],
            ["removes the view", <GtkBox key="empty" />],
        ])("%s without a warning", async (_change, next) => {
            const criticals = await collectCriticals(async () => {
                const { rerender } = await render(<View key="view" pane={before} />);
                await rerender(<View key="view" pane={after} />);
                await collect();
                await rerender(next);
                await collect();
            });

            expect(criticals).toEqual([]);
        });
    });

    it("shows the child in another layout after its slot is removed", async () => {
        const { rerender } = await render(<View pane={PANE} />);
        await rerender(<View />);
        await collect();
        await rerender(<View layoutName="narrow" />);
        expect(screen.getByText("Details")).toBeRooted();
    });

    it("keeps the default widget of the window when a slot is added", async () => {
        const window = createRef<Gtk.Window>();
        const save = createRef<Gtk.Button>();

        const view = (pane: ReactNode) => (
            <GtkWindow ref={window}>
                <View pane={pane} mainSlot={<GtkButton ref={save} label="Save" receivesDefault />} />
            </GtkWindow>
        );

        const { rerender } = await render(view(null));

        await act(() => {
            window.current?.setDefaultWidget(save.current);
        });

        await rerender(view(PANE));
        expect(screen.getByText("Details")).toBeRooted();
        expect(window.current?.getDefaultWidget()).toBe(save.current);
    });

    it("shows and hides the child of a slot rendered into a view that the app builds", async () => {
        const window = new Gtk.Window();
        const box = new Gtk.Box();
        const child = new Gtk.Label({ label: "Built" });

        (() => {
            const view = new Adw.MultiLayoutView();
            view.addLayout(new Adw.Layout({ content: box }));
            view.setChild("pane", child);
            window.setChild(view);
        })();

        const shown: boolean[] = [];

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<GtkBox />);

            for (const content of [PANE, null, <AdwLayoutSlot key="other" id="other" />, PANE, null]) {
                await rerender(createPortal(content, box));
                await collect();
                child.setLabel(`${child.getLabel()} again`);
                shown.push(child.getRoot() === window);
            }

            window.destroy();
            await collect();
        });

        expect(criticals).toEqual([]);
        expect(shown).toEqual([true, false, false, true, false]);
    });

    it("releases a removed slot once another layout is shown", async () => {
        const slot = createRef<Adw.LayoutSlot>();
        const { rerender } = await render(<View pane={<AdwLayoutSlot ref={slot} id="pane" />} />);
        const removed = slot.current === null ? null : new WeakRef(slot.current);
        await rerender(<View />);
        await rerender(<View layoutName="narrow" />);
        await rerender(<View />);
        await collect();
        expect(removed?.deref()).toBeUndefined();
    });
});
