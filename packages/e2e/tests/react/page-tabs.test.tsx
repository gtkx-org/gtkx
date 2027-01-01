import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwInlineViewSwitcher,
    AdwTabBar,
    AdwTabPage,
    AdwTabView,
    AdwViewStack,
    AdwViewStackPage,
    AdwViewSwitcher,
    AdwViewSwitcherSidebar,
} from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel, GtkStack, GtkStackPage, GtkStackSwitcher } from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, useLayoutEffect, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { frames } from "../helpers/frames.js";

type Switcher = (stack: Adw.ViewStack | null) => ReactNode;
type PagesProps = { titles: string[]; children: Switcher; visible?: string };

const TITLES = ["Files", "Services", "History"];

const Pages = ({ titles, children, visible }: PagesProps) => {
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton name="back" label="Back" />
            {children(stack)}
            <AdwViewStack ref={setStack} visibleChildName={visible}>
                {titles.map((title) => (
                    <AdwViewStackPage key={title} name={title} title={title}>
                        <GtkLabel label={`${title} page`} />
                    </AdwViewStackPage>
                ))}
            </AdwViewStack>
        </GtkBox>
    );
};

const StackPages = ({ titles }: { titles: string[] }) => {
    const [stack, setStack] = useState<Gtk.Stack | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkStackSwitcher stack={stack} />
            <GtkStack ref={setStack}>
                {titles.map((title) => (
                    <GtkStackPage key={title} name={title} title={title}>
                        <GtkLabel label={`${title} page`} />
                    </GtkStackPage>
                ))}
            </GtkStack>
        </GtkBox>
    );
};

const RestoredTabs = () => {
    const [view, setView] = useState<Adw.TabView | null>(null);

    useLayoutEffect(() => {
        view?.setSelectedPage(view.getNthPage(15));
    }, [view]);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL} widthRequest={900}>
            <AdwTabBar name="bar" view={view} />
            <AdwTabView ref={setView}>
                {view &&
                    Array.from({ length: 30 }, (_, index) => (
                        <AdwTabPage key={index} title={`Tab ${String(index)}`}>
                            <GtkLabel label={`Page ${String(index)}`} />
                        </AdwTabPage>
                    ))}
            </AdwTabView>
        </GtkBox>
    );
};

const focusTab = (title: string): Gtk.Widget | null => {
    const label = screen.getAllByText(title).find((widget) => widget.getMapped()) ?? null;
    let tab: Gtk.Widget | null = label;

    while (tab !== null && !tab.grabFocus()) {
        tab = tab.getParent();
    }

    return tab;
};

describe.runIf(future.v3UseGlitter)("a switcher whose stack gets another page", () => {
    it.each<[string, (titles: string[]) => ReactNode]>([
        ["AdwViewSwitcher", (titles) => <Pages titles={titles}>{(stack) => <AdwViewSwitcher stack={stack} />}</Pages>],
        [
            "AdwInlineViewSwitcher",
            (titles) => <Pages titles={titles}>{(stack) => <AdwInlineViewSwitcher stack={stack} />}</Pages>,
        ],
        [
            "AdwViewSwitcherSidebar",
            (titles) => <Pages titles={titles}>{(stack) => <AdwViewSwitcherSidebar stack={stack} />}</Pages>,
        ],
        ["GtkStackSwitcher", (titles) => <StackPages titles={titles} />],
    ])("%s keeps the focus on the tab that has it", async (_switcher, app) => {
        const { rerender } = await render(app(TITLES));
        const tab = focusTab("History");
        expect(tab).toHaveFocus();
        await rerender(app([...TITLES, "Settings"]));
        expect(screen.getAllByText("Settings")).not.toEqual([]);
        expect(tab).toBeRooted();
        expect(tab).toHaveFocus();
    });
});

describe.runIf(future.v3UseGlitter)("an AdwViewSwitcher", () => {
    it("gets the focus at the tab of the visible page", async () => {
        const app = (visible: string): ReactNode => (
            <Pages titles={TITLES} visible={visible}>
                {(stack) => <AdwViewSwitcher stack={stack} />}
            </Pages>
        );

        const { rerender } = await render(app("History"));
        await rerender(app("Files"));
        const back = screen.getByName("back");
        back.grabFocus();
        await userEvent.tab(back);
        expect(screen.getByRole(Gtk.AccessibleRole.TAB, { name: "Files" })).toHaveFocus();
    });
});

describe.runIf(future.v3UseGlitter)("the pages of an AdwViewStack", () => {
    it("end each section where the next one starts", async () => {
        const stack = createRef<Adw.ViewStack>();

        await render(
            <AdwViewStack ref={stack}>
                {["Inbox", "Sent", "Work", "Home"].map((title) => (
                    <AdwViewStackPage key={title} name={title} title={title} startsSection={title === "Work"}>
                        <GtkLabel label={title} />
                    </AdwViewStackPage>
                ))}
            </AdwViewStack>,
        );

        const pages = stack.current?.getPages();

        const sections =
            pages instanceof Gtk.SectionModel ? [0, 2, 3].map((position) => pages.getSection(position)) : [];

        expect(sections).toEqual([
            [0, 2],
            [2, 4],
            [2, 4],
        ]);
    });
});

describe.runIf(future.v3UseGlitter)("the tabs of an AdwTabView", () => {
    it("show the selected one when the pages come after the bar", async () => {
        await render(<RestoredTabs />);
        const bar = screen.getByName("bar");

        await waitFor(() => {
            const [, bounds] = screen.getByRole(Gtk.AccessibleRole.TAB, { name: "Tab 15" }).computeBounds(bar);
            expect(bounds.getX()).toBeGreaterThanOrEqual(0);
            expect(bounds.getX()).toBeLessThan(bar.getWidth());
        });
    });

    it("log nothing when many pages are added to a narrow bar at once", async () => {
        const Tabs = ({ count }: { count: number }) => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <GtkBox name="tabs" orientation={Gtk.Orientation.VERTICAL} widthRequest={400} halign={Gtk.Align.START}>
                    <AdwTabBar view={view} />
                    <AdwTabView ref={setView}>
                        {Array.from({ length: count }, (_, index) => (
                            <AdwTabPage key={index} title={`Page ${String(index)}`}>
                                <GtkLabel />
                            </AdwTabPage>
                        ))}
                    </AdwTabView>
                </GtkBox>
            );
        };

        const { rerender } = await render(<Tabs count={2} />, { areAnimationsEnabled: true });
        await frames(screen.getByName("tabs"), 3);

        const criticals = await collectCriticals(async () => {
            await rerender(<Tabs count={22} />);
            await frames(screen.getByName("tabs"), 10);
        });

        expect(criticals).toEqual([]);
    });

    it("have no accessible parent once their page is closed", async () => {
        const view = createRef<Adw.TabView>();

        const app = (titles: string[]): ReactNode => (
            <AdwTabView ref={view}>
                {titles.map((title) => (
                    <AdwTabPage key={title} title={title}>
                        <GtkLabel label={title} />
                    </AdwTabPage>
                ))}
            </AdwTabView>
        );

        const { rerender } = await render(app(["One", "Two"]));
        const closed = view.current?.getNthPage(1);
        await rerender(app(["One"]));

        const criticals = await collectCriticals(() => {
            expect(closed?.getAccessibleParent()).toBeNull();
        });

        expect(criticals).toEqual([]);
    });
});

describe.runIf(future.v3UseGlitter)("a GtkStack that loses a page while it shows another one", () => {
    const createStack = (): Gtk.Stack => {
        const stack = new Gtk.Stack();

        for (const title of TITLES) {
            stack.addTitled(new Gtk.Label(), title, title);
        }

        return stack;
    };

    const removeFirst = (stack: Gtk.Stack): void => {
        const first = stack.getChildByName("Files");

        if (first !== null) {
            stack.remove(first);
        }
    };

    it("still tells that the selection changed", () => {
        const stack = createStack();
        const pages = stack.getPages();
        const onSelectionChanged = vi.fn();

        stack.connect("notify::visible-child", () => {
            removeFirst(stack);
        });

        pages.connect("selection-changed", onSelectionChanged);
        stack.setVisibleChildName("History");
        expect(onSelectionChanged).toHaveBeenCalled();
    });

    it.each([
        ["GtkStackSwitcher", Gtk.StackSwitcher],
        ["GtkStackSidebar", Gtk.StackSidebar],
    ])("logs nothing in a %s", async (_name, Switcher) => {
        const stack = createStack();
        const pages = stack.getPages();

        pages.connect("selection-changed", () => {
            removeFirst(stack);
        });

        const switcher = new Switcher();
        switcher.setStack(stack);

        const criticals = await collectCriticals(() => {
            stack.setVisibleChildName("History");
        });

        expect(stack.getChildByName("Files")).toBeNull();
        expect(criticals).toEqual([]);
    });
});
