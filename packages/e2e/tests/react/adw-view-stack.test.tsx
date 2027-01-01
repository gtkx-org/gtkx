import type { ReactNode, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwInlineViewSwitcher, AdwStatusPage, AdwViewStack, AdwViewStackPage } from "@gtkx/jsx/adw";
import { GtkAdjustment, GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { flushSync } from "@gtkx/react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@gtkx/testing";
import { renderChildren } from "@gtkx/testing/internal";
import { createRef, useImperativeHandle, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { gcUntil } from "../helpers/native-utils.js";

type StackRef = RefObject<Adw.ViewStack | null>;
type RootSpec = { key: string; isBoxed: boolean };
type LoadedSpec = { key: string; isLoaded: boolean };

type NotifiedRootProps = {
    stackRef: StackRef;
    isBoxed: boolean;
    onNotifyFirstTitle: (value: string | null) => void;
    onNotifySecondTitle: (value: string | null) => void;
};

type LabeledTabsProps = { names?: string[]; hiddenName?: string; isOtherStack?: boolean };

const DRAG_SWITCH_DELAY = 500;

const pageNames = (stack: Adw.ViewStack | null): string[] => {
    const pages = stack?.getPages();
    const names: string[] = [];
    const count = pages?.getNItems() ?? 0;

    for (let index = 0; index < count; index += 1) {
        const page = pages?.getItem(index);

        if (page instanceof Adw.ViewStackPage) {
            names.push(page.getName() ?? "");
        }
    }

    return names;
};

const viewPage = (stack: Adw.ViewStack | null, name: string): Adw.ViewStackPage | undefined => {
    const child = stack?.getChildByName(name);

    return child ? stack?.getPage(child) : undefined;
};

const pageRoot = (label: string, isBoxed: boolean): ReactNode => {
    if (isBoxed) {
        return (
            <GtkBox>
                <GtkLabel>{label}</GtkLabel>
            </GtkBox>
        );
    }

    return <GtkLabel>{label}</GtkLabel>;
};

const countLive = (labels: readonly WeakRef<Gtk.Widget>[]): number =>
    new Set(labels.map((label) => label.deref()).filter((label) => label !== undefined)).size;

const SwitchedPages = ({ isSwitcherFirst }: { isSwitcherFirst: boolean }) => {
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);
    const switcher = <AdwInlineViewSwitcher key="switcher" stack={stack} />;

    return (
        <GtkBox>
            {isSwitcherFirst && switcher}
            <AdwViewStack key="stack" ref={setStack}>
                <AdwViewStackPage name="general" title="General">
                    <GtkBox />
                </AdwViewStackPage>
                <AdwViewStackPage name="advanced" title="Advanced">
                    <GtkBox />
                </AdwViewStackPage>
            </AdwViewStack>
            {!isSwitcherFirst && switcher}
        </GtkBox>
    );
};

const buildRootPages = (stackRef: StackRef) => (pages: RootSpec[]) => (
    <AdwViewStack ref={stackRef}>
        {pages.map((page) => (
            <AdwViewStackPage key={page.key} name={page.key} title={page.key}>
                {pageRoot(page.key, page.isBoxed)}
            </AdwViewStackPage>
        ))}
    </AdwViewStack>
);

const buildLoadedPages = (stackRef: StackRef) => (pages: LoadedSpec[]) => (
    <AdwViewStack ref={stackRef}>
        {pages.map((page) => (
            <AdwViewStackPage key={page.key} name={page.key} title={page.key}>
                {page.isLoaded ? <GtkLabel>{page.key}</GtkLabel> : null}
            </AdwViewStackPage>
        ))}
    </AdwViewStack>
);

const plain = (keys: string[]): RootSpec[] => keys.map((key) => ({ key, isBoxed: false }));

const boxed = (keys: string[], boxedKeys: string[]): RootSpec[] =>
    keys.map((key) => ({ key, isBoxed: boxedKeys.includes(key) }));

const loaded = (keys: string[], unloadedKeys: string[]): LoadedSpec[] =>
    keys.map((key) => ({ key, isLoaded: !unloadedKeys.includes(key) }));

function NotifiedRoot({ stackRef, isBoxed, onNotifyFirstTitle, onNotifySecondTitle }: NotifiedRootProps) {
    return (
        <AdwViewStack ref={stackRef}>
            <AdwViewStackPage name="first" title="First" iconName="go-home-symbolic" onNotifyTitle={onNotifyFirstTitle}>
                {pageRoot("First", isBoxed)}
            </AdwViewStackPage>
            <AdwViewStackPage name="second" title="Second" onNotifyTitle={onNotifySecondTitle}>
                <GtkLabel>Second</GtkLabel>
            </AdwViewStackPage>
        </AdwViewStack>
    );
}

const LabeledTabs = ({ names = ["first", "second"], hiddenName, isOtherStack = false }: LabeledTabsProps) => {
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);
    const [otherStack, setOtherStack] = useState<Adw.ViewStack | null>(null);

    return (
        <GtkBox>
            <AdwInlineViewSwitcher stack={isOtherStack ? otherStack : stack} />
            <AdwViewStack ref={setStack}>
                {names.map((name) => (
                    <AdwViewStackPage key={name} name={name} title={name} visible={name !== hiddenName}>
                        <GtkLabel>{`Page ${name}`}</GtkLabel>
                    </AdwViewStackPage>
                ))}
            </AdwViewStack>
            <AdwViewStack ref={setOtherStack}>
                <AdwViewStackPage name="first" title="first">
                    <GtkBox />
                </AdwViewStackPage>
            </AdwViewStack>
        </GtkBox>
    );
};

const enterDrag = async (tab: Adw.Toggle | null | undefined): Promise<void> => {
    const controller = tab?.getChild()?.observeControllers().getItem(0);

    if (!(controller instanceof Gtk.DropControllerMotion)) {
        throw new Error("The tab has no controller for drags over it");
    }

    await fireEvent(controller, "enter", 0, 0);
};

const passDragSwitchDelay = (): Promise<void> =>
    new Promise((resolve) => {
        GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, DRAG_SWITCH_DELAY, () => {
            resolve();

            return GLib.SOURCE_REMOVE;
        });
    });

const collectCriticals = (domain: string): string[] => {
    const messages: string[] = [];

    const handler = GLib.logSetHandler(domain, GLib.LogLevelFlags.LEVEL_CRITICAL, (_domain, _level, message) => {
        messages.push(message);
    });

    onTestFinished(() => {
        GLib.logRemoveHandler(domain, handler);
    });

    return messages;
};

function SwitchedStack({ pages }: { pages: RootSpec[] }) {
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);

    return (
        <GtkBox>
            <AdwInlineViewSwitcher stack={stack} displayMode={Adw.InlineViewSwitcherDisplayMode.ICONS} />
            <AdwViewStack ref={setStack}>
                {pages.map((page) => (
                    <AdwViewStackPage key={page.key} name={page.key} title={page.key}>
                        {pageRoot(page.key, page.isBoxed)}
                    </AdwViewStackPage>
                ))}
            </AdwViewStack>
        </GtkBox>
    );
}

const FadingPages = ({ stackRef }: { stackRef: StackRef }) => {
    const [names, setNames] = useState(["a", "b", "c"]);
    useImperativeHandle(setFadingPages, () => setNames);

    return (
        <AdwViewStack ref={stackRef} enableTransitions>
            {names.map((name) => (
                <AdwViewStackPage key={name} name={name} title={name}>
                    <GtkLabel label={name} />
                </AdwViewStackPage>
            ))}
        </AdwViewStack>
    );
};

describe("render - ViewStack page title", () => {
    it.each([
        { change: "added at the end", pages: plain(["a", "b", "c"]) },
        { change: "added before the others", pages: plain(["c", "a", "b"]) },
        { change: "moved", pages: plain(["b", "a"]) },
        { change: "given another root widget", pages: boxed(["a", "b"], ["a"]) },
    ])("gives an icon-only switcher the title of a page that is $change", async ({ pages }) => {
        const { rerender } = await render(<SwitchedStack pages={plain(["a", "b"])} />);
        const criticals = collectCriticals("GLib");
        await rerender(<SwitchedStack pages={pages} />);
        expect(criticals).toEqual([]);
    });

    it("names each page for screen readers, also after its title changes", async () => {
        const pages = (titles: string[]) => (
            <AdwViewStack>
                {titles.map((title, index) => (
                    <AdwViewStackPage key={index} title={title}>
                        <GtkLabel>{title}</GtkLabel>
                    </AdwViewStackPage>
                ))}
            </AdwViewStack>
        );

        const expectNames = (names: string[]) => {
            for (const name of names) {
                const page = screen.getByRole(Gtk.AccessibleRole.TAB_PANEL, { name, hidden: true, as: Gtk.Accessible });
                expect(page).toHaveAccessibleProperty(Gtk.AccessibleProperty.LABEL, name);
            }
        };

        const { rerender } = await render(pages(["Inbox", "Archive"]));
        expectNames(["Inbox", "Archive"]);
        await rerender(pages(["Inbox", "Trash", "Archive"]));
        expectNames(["Inbox", "Trash", "Archive"]);
    });

    it("leaves a page without a title untitled", async () => {
        const stackRef = createRef<Adw.ViewStack>();

        await render(
            <AdwViewStack ref={stackRef}>
                <AdwViewStackPage name="untitled">
                    <GtkLabel>Untitled</GtkLabel>
                </AdwViewStackPage>
                <AdwStatusPage title="No results" />
            </AdwViewStack>,
        );

        const pages = stackRef.current?.getPages();

        const titles = [pages?.getItem(0), pages?.getItem(1)].map((page) =>
            page instanceof Adw.ViewStackPage ? page.getTitle() : undefined,
        );

        expect(titles).toEqual([null, null]);
    });
});

const setFadingPages = createRef<(names: string[]) => void>();

describe("render - ViewStack transition", () => {
    it.each([
        { change: "leaves", to: ["b", "c"] },
        { change: "moves", to: ["b", "c", "a"] },
        { change: "gets a page before it", to: ["x", "a", "b", "c"] },
    ])("goes on when the page it fades out $change", async ({ to }) => {
        const stackRef = createRef<Adw.ViewStack>();
        await render(<FadingPages stackRef={stackRef} />, { areAnimationsEnabled: true });
        const stack = stackRef.current;

        if (stack === null) {
            throw new Error("The stack was not mounted");
        }

        await act(() => {
            stack.setVisibleChildName("b");
            expect(stack.getTransitionRunning()).toBe(true);
            flushSync(() => setFadingPages.current?.(to));
        });

        await waitFor(() => {
            expect(stack.getTransitionRunning()).toBe(false);
        });

        expect(stack.getVisibleChildName()).toBe("b");
        expect(screen.getByText("b")).toBeVisible();
    });

    it("does not report a page that leaves as hidden", async () => {
        const onNotifyVisible = vi.fn();

        const build = (names: string[]) => (
            <AdwViewStack>
                {names.map((name) => (
                    <AdwViewStackPage key={name} name={name} onNotifyVisible={onNotifyVisible}>
                        <GtkLabel label={name} />
                    </AdwViewStackPage>
                ))}
            </AdwViewStack>
        );

        const { rerender } = await renderChildren(["a", "b", "c"], build);
        await rerender(["a", "c"]);
        expect(onNotifyVisible).not.toHaveBeenCalled();
    });
});

describe("render - ViewStack page order", () => {
    it("keeps the declared order when a middle page's root widget is replaced", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const { rerender } = await renderChildren(plain(["a", "b", "c"]), buildRootPages(stackRef));
        expect(pageNames(stackRef.current)).toEqual(["a", "b", "c"]);
        await rerender(boxed(["a", "b", "c"], ["b"]));
        expect(pageNames(stackRef.current)).toEqual(["a", "b", "c"]);
        expect(stackRef.current?.getChildByName("b")).toBeInstanceOf(Gtk.Box);
        expect(viewPage(stackRef.current, "b")).toHaveObjectProperty("title", "b");
        expect(viewPage(stackRef.current, "a")).toHaveObjectProperty("title", "a");
    });

    it("keeps the declared order when every page but the last is replaced", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const { rerender } = await renderChildren(plain(["a", "b", "c"]), buildRootPages(stackRef));
        await rerender(boxed(["a", "b", "c"], ["a", "b"]));
        expect(pageNames(stackRef.current)).toEqual(["a", "b", "c"]);
        expect(stackRef.current?.getChildByName("a")).toBeInstanceOf(Gtk.Box);
        expect(stackRef.current?.getChildByName("b")).toBeInstanceOf(Gtk.Box);
    });

    it("keeps the declared order when the last page's root widget is replaced", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const { rerender } = await renderChildren(plain(["a", "b", "c"]), buildRootPages(stackRef));
        await rerender(boxed(["a", "b", "c"], ["c"]));
        expect(pageNames(stackRef.current)).toEqual(["a", "b", "c"]);
        expect(stackRef.current?.getChildByName("c")).toBeInstanceOf(Gtk.Box);
    });

    it("keeps the reordered order when a moved page's root widget is replaced", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const { rerender } = await renderChildren(plain(["a", "b", "c"]), buildRootPages(stackRef));
        await rerender(plain(["b", "a", "c"]));
        expect(pageNames(stackRef.current)).toEqual(["b", "a", "c"]);
        await rerender(boxed(["b", "a", "c"], ["a"]));
        expect(pageNames(stackRef.current)).toEqual(["b", "a", "c"]);
        expect(stackRef.current?.getChildByName("a")).toBeInstanceOf(Gtk.Box);
    });

    it("returns a page to its declared slot when its content comes back", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const { rerender } = await renderChildren(loaded(["a", "b", "c"], []), buildLoadedPages(stackRef));
        await rerender(loaded(["a", "b", "c"], ["b"]));
        expect(pageNames(stackRef.current)).toEqual(["a", "c"]);
        await rerender(loaded(["a", "b", "c"], []));
        expect(pageNames(stackRef.current)).toEqual(["a", "b", "c"]);
        expect(stackRef.current?.getChildByName("b")).toBeInstanceOf(Gtk.Label);
    });

    it("places a new page before a page that has no content yet", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const { rerender } = await renderChildren(loaded(["a", "b", "c"], ["b"]), buildLoadedPages(stackRef));
        expect(pageNames(stackRef.current)).toEqual(["a", "c"]);
        await rerender(loaded(["a", "x", "b", "c"], ["b"]));
        expect(pageNames(stackRef.current)).toEqual(["a", "x", "c"]);
        await rerender(loaded(["a", "x", "b", "c"], []));
        expect(pageNames(stackRef.current)).toEqual(["a", "x", "b", "c"]);
    });

    it("inserts a page in the middle", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const { rerender } = await renderChildren(plain(["first", "last"]), buildRootPages(stackRef));
        await rerender(plain(["first", "middle", "last"]));
        expect(pageNames(stackRef.current)).toEqual(["first", "middle", "last"]);
    });

    it("removes a page from the middle", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const { rerender } = await renderChildren(plain(["a", "b", "c"]), buildRootPages(stackRef));
        await rerender(plain(["a", "c"]));
        expect(pageNames(stackRef.current)).toEqual(["a", "c"]);
    });

    it("keeps page handlers connected after a root widget is replaced", async () => {
        const stackRef = createRef<Adw.ViewStack>();
        const first: (string | null)[] = [];
        const second: (string | null)[] = [];

        const onNotifyFirstTitle = (value: string | null): void => {
            first.push(value);
        };

        const onNotifySecondTitle = (value: string | null): void => {
            second.push(value);
        };

        const { rerender } = await render(
            <NotifiedRoot
                stackRef={stackRef}
                isBoxed={false}
                onNotifyFirstTitle={onNotifyFirstTitle}
                onNotifySecondTitle={onNotifySecondTitle}
            />,
        );

        await rerender(
            <NotifiedRoot
                stackRef={stackRef}
                isBoxed={true}
                onNotifyFirstTitle={onNotifyFirstTitle}
                onNotifySecondTitle={onNotifySecondTitle}
            />,
        );

        viewPage(stackRef.current, "first")?.setTitle("Renamed first");
        viewPage(stackRef.current, "second")?.setTitle("Renamed second");
        expect(first).toEqual(["Renamed first"]);
        expect(second).toEqual(["Renamed second"]);
        expect(viewPage(stackRef.current, "first")).toHaveObjectProperty("iconName", "go-home-symbolic");
    });

    it("throws when a page's root widget is replaced by a non-widget", async () => {
        const stackRef = createRef<Adw.ViewStack>();

        const { rerender } = await render(
            <AdwViewStack ref={stackRef}>
                <AdwViewStackPage name="first" title="First">
                    <GtkLabel>First</GtkLabel>
                </AdwViewStackPage>
            </AdwViewStack>,
        );

        await expect(
            rerender(
                <AdwViewStack ref={stackRef}>
                    <AdwViewStackPage name="first" title="First">
                        <GtkAdjustment />
                    </AdwViewStackPage>
                </AdwViewStack>,
            ),
        ).rejects.toThrow();
    });
});

describe("render - unmounted InlineViewSwitcher", () => {
    it.each([
        ["before", true],
        ["after", false],
    ])("frees the tab labels of a switcher %s its stack", async (_place, isSwitcherFirst) => {
        const labels: WeakRef<Gtk.Widget>[] = [];

        for (let round = 0; round < 5; round++) {
            await render(<SwitchedPages isSwitcherFirst={isSwitcherFirst} />);

            for (const title of ["General", "Advanced"]) {
                labels.push(new WeakRef(await screen.findByText(title)));
            }

            await cleanup();
        }

        await gcUntil(() => countLive(labels) <= 2);
        expect(countLive(labels)).toBeLessThanOrEqual(2);
    });
});

describe("render - mounted InlineViewSwitcher", () => {
    it.each<{ change: string; props: LabeledTabsProps }>([
        { change: "a page is added", props: { names: ["first", "second", "third"] } },
        { change: "a page is hidden", props: { hiddenName: "second" } },
        { change: "the stack changes", props: { isOtherStack: true } },
    ])("frees the labels of the tabs it replaces when $change", async ({ props }) => {
        const labels: WeakRef<Gtk.Widget>[] = [];
        const { rerender } = await render(<LabeledTabs />);

        for (let round = 0; round < 5; round++) {
            for (const change of [props, {}]) {
                await rerender(<LabeledTabs {...change} />);
                labels.push(new WeakRef(await screen.findByText("first")));
            }
        }

        await gcUntil(() => countLive(labels) <= 2);
        expect(countLive(labels)).toBeLessThanOrEqual(2);
        expect(screen.getByText("first")).toBeVisible();
        expect(screen.getByText("second")).toBeVisible();
    });

    it("switches to the page of a tab under a drag only if the tab stays when a page is added", async () => {
        const { rerender } = await render(<LabeledTabs />);
        const group = (await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "second" })).getParent();
        const tab = group instanceof Adw.ToggleGroup ? group.getToggle(1) : null;
        await enterDrag(tab);
        await rerender(<LabeledTabs names={["first", "second", "third"]} />);
        await passDragSwitchDelay();
        expect(tab).toHaveObjectProperty("label", "second");
        expect(screen.queryAllByText("Page second")).toHaveLength(future.v3UseGlitter ? 1 : 0);
    });
});
