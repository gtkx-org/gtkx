import type { GtkNotebookPageElementProps } from "@gtkx/jsx/gtk";
import type { ReactNode, RefObject } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkEntry,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkNotebook,
    GtkNotebookPage,
} from "@gtkx/jsx/gtk";
import { flushSync } from "@gtkx/react";
import { act, getWidgetText, render, screen, userEvent } from "@gtkx/testing";
import { renderChildren } from "@gtkx/testing/internal";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { buildLabelNotebook, buildPlainNotebook } from "../helpers/notebook-render.js";

type NotebookPageMetadata = Pick<GtkNotebookPageElementProps, "tabLabel" | "tabExpand" | "tabFill">;
type NotebookFixture = { notebook: Gtk.Notebook; switchPageCalls: unknown[][] };

const TAB_LABELS = ["Tab one", "Tab two", "Tab three"];

const requireNotebook = (notebook: Gtk.Notebook | null): Gtk.Notebook => {
    if (notebook === null) {
        throw new Error("The notebook was not mounted");
    }

    return notebook;
};

const requireWidget = <T extends Gtk.Widget>(widget: T | null): T => {
    if (widget === null) {
        throw new Error("The widget was not mounted");
    }

    return widget;
};

const getPageLabels = (notebook: Gtk.Notebook): string[] =>
    Array.from({ length: notebook.getNPages() }, (_, index) => {
        const page = notebook.getNthPage(index);

        if (page === null) {
            throw new Error("The notebook page was not found");
        }

        const tab = notebook.getPage(page).tab;

        if (tab === null) {
            throw new Error("The notebook tab was not found");
        }

        return getWidgetText(tab) ?? "";
    });

const renderPage = async (pageProps: NotebookPageMetadata) => {
    const notebookRef = createRef<Gtk.Notebook>();
    const contentRef = createRef<Gtk.Label>();

    await render(
        <GtkNotebook ref={notebookRef}>
            <GtkNotebookPage {...pageProps}>
                <GtkLabel ref={contentRef}>Content</GtkLabel>
            </GtkNotebookPage>
        </GtkNotebook>,
    );

    return notebookRef.current?.getPage(contentRef.current as Gtk.Widget);
};

const notebookElement = (
    ref: RefObject<Gtk.Notebook | null>,
    onSwitchPage: (...args: unknown[]) => void,
    labels: string[] = TAB_LABELS,
): ReactNode => (
    <GtkNotebook ref={ref} onSwitchPage={onSwitchPage}>
        {labels.map((label, index) => (
            <GtkNotebookPage key={label} tabLabel={label}>
                <GtkLabel>{`Page ${String(index)}`}</GtkLabel>
            </GtkNotebookPage>
        ))}
    </GtkNotebook>
);

const renderFixture = async (wrap: (book: ReactNode) => ReactNode = (book) => book): Promise<NotebookFixture> => {
    const ref = createRef<Gtk.Notebook>();
    const switchPageCalls: unknown[][] = [];

    const onSwitchPage = (...args: unknown[]): void => {
        switchPageCalls.push(args);
    };

    await render(wrap(notebookElement(ref, onSwitchPage)));

    return { notebook: ref.current as Gtk.Notebook, switchPageCalls };
};

const renderAndClick = async (text: string): Promise<NotebookFixture> => {
    const fixture = await renderFixture();
    await userEvent.click(screen.getByText(text));

    return fixture;
};

describe("render - Notebook", () => {
    describe("GtkNotebook", () => {
        it("creates Notebook widget", async () => {
            const ref = createRef<Gtk.Notebook>();
            await render(<GtkNotebook ref={ref} />);
            expect(ref.current).not.toBeNull();
        });
    });

    describe("NotebookPage", () => {
        it("adds page with label", async () => {
            const notebookRef = createRef<Gtk.Notebook>();

            await render(
                <GtkNotebook ref={notebookRef}>
                    <GtkNotebookPage tabLabel="Tab 1">
                        <GtkLabel>Page 1 Content</GtkLabel>
                    </GtkNotebookPage>
                </GtkNotebook>,
            );

            const labels = getPageLabels(notebookRef.current as Gtk.Notebook);
            expect(labels).toHaveLength(1);
            expect(labels).toEqual(["Tab 1"]);
        });
    });

    describe("page management", () => {
        it("inserts page before existing page", async () => {
            const notebookRef = createRef<Gtk.Notebook>();
            const { rerender } = await renderChildren(["First", "Last"], buildLabelNotebook(notebookRef));
            const notebook = requireNotebook(notebookRef.current);
            expect(getPageLabels(notebook)).toEqual(["First", "Last"]);
            await rerender(["First", "Middle", "Last"]);
            expect(notebookRef.current).toBe(notebook);
            expect(getPageLabels(notebook)).toEqual(["First", "Middle", "Last"]);
        });

        it("removes page", async () => {
            const notebookRef = createRef<Gtk.Notebook>();
            const { rerender } = await renderChildren(["A", "B", "C"], buildLabelNotebook(notebookRef));
            await rerender(["A", "C"]);
            const labels = getPageLabels(notebookRef.current as Gtk.Notebook);
            expect(labels).toEqual(["A", "C"]);
        });

        it("keeps the page order when a page's root widget is replaced", async () => {
            const notebookRef = createRef<Gtk.Notebook>();
            const firstRef = createRef<Gtk.Label>();
            const middleRef = createRef<Gtk.Box>();
            const lastRef = createRef<Gtk.Label>();

            function App({ isBoxed }: { isBoxed: boolean }) {
                return (
                    <GtkNotebook ref={notebookRef}>
                        <GtkNotebookPage tabLabel="A">
                            <GtkLabel ref={firstRef}>A</GtkLabel>
                        </GtkNotebookPage>
                        <GtkNotebookPage tabLabel="B">
                            {isBoxed ? <GtkBox ref={middleRef} /> : <GtkLabel>B</GtkLabel>}
                        </GtkNotebookPage>
                        <GtkNotebookPage tabLabel="C">
                            <GtkLabel ref={lastRef}>C</GtkLabel>
                        </GtkNotebookPage>
                    </GtkNotebook>
                );
            }

            const { rerender } = await render(<App isBoxed={false} />);
            await rerender(<App isBoxed={true} />);
            const notebook = notebookRef.current as Gtk.Notebook;
            expect(notebook.getNPages()).toBe(3);
            expect(notebook.getNthPage(0)).toBe(firstRef.current);
            expect(notebook.getNthPage(1)).toBe(middleRef.current);
            expect(notebook.getNthPage(2)).toBe(lastRef.current);
        });

        it("updates tab label when prop changes", async () => {
            const notebookRef = createRef<Gtk.Notebook>();

            function App({ label }: { label: string }) {
                return (
                    <GtkNotebook ref={notebookRef}>
                        <GtkNotebookPage tabLabel={label}>
                            <GtkLabel>Content</GtkLabel>
                        </GtkNotebookPage>
                    </GtkNotebook>
                );
            }

            const { rerender } = await render(<App label="Initial" />);
            const notebook = requireNotebook(notebookRef.current);
            expect(getPageLabels(notebook)).toEqual(["Initial"]);
            await rerender(<App label="Updated" />);
            expect(notebookRef.current).toBe(notebook);
            expect(getPageLabels(notebook)).toEqual(["Updated"]);
        });
    });
});

describe("render - NotebookPage", () => {
    it("adds page to Notebook", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        await renderChildren(["Page 1"], buildPlainNotebook(notebookRef));
        expect(notebookRef.current?.getNPages()).toBe(1);
    });

    it("sets page tab label", async () => {
        const page = await renderPage({ tabLabel: "My Tab" });
        expect(page).toHaveObjectProperty("tabLabel", "My Tab");
    });

    it("updates tab label on prop change", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const contentRef = createRef<Gtk.Label>();

        function App({ labelText }: { labelText: string }) {
            return (
                <GtkNotebook ref={notebookRef}>
                    <GtkNotebookPage tabLabel={labelText}>
                        <GtkLabel ref={contentRef}>Content</GtkLabel>
                    </GtkNotebookPage>
                </GtkNotebook>
            );
        }

        const { rerender } = await render(<App labelText="Initial" />);
        const notebook = requireNotebook(notebookRef.current);
        const content = contentRef.current;

        if (content === null) {
            throw new Error("The notebook content was not mounted");
        }

        const page = notebook.getPage(content);
        expect(page).toHaveObjectProperty("tabLabel", "Initial");
        await rerender(<App labelText="Updated" />);
        expect(notebookRef.current).toBe(notebook);
        expect(contentRef.current).toBe(content);
        expect(notebook.getPage(content)).toBe(page);
        expect(page).toHaveObjectProperty("tabLabel", "Updated");
    });

    it("adds multiple pages", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        await renderChildren(["Page 1", "Page 2", "Page 3"], buildPlainNotebook(notebookRef));
        expect(notebookRef.current?.getNPages()).toBe(3);
    });

    it("removes page from Notebook", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const { rerender } = await renderChildren(["A", "B", "C"], buildPlainNotebook(notebookRef));
        expect(notebookRef.current?.getNPages()).toBe(3);
        await rerender(["A", "C"]);
        expect(notebookRef.current?.getNPages()).toBe(2);
    });

    it("handles page reordering", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const { rerender } = await renderChildren(["First", "Second", "Third"], buildPlainNotebook(notebookRef));
        const notebook = requireNotebook(notebookRef.current);
        expect(getPageLabels(notebook)).toEqual(["First", "Second", "Third"]);
        await rerender(["Second", "First", "Third"]);
        expect(notebookRef.current).toBe(notebook);
        expect(getPageLabels(notebook)).toEqual(["Second", "First", "Third"]);
    });

    it("attaches the page when content is inserted before an existing tab wrapper element", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const contentRef = createRef<Gtk.Label>();

        function App({ shouldShowContent }: { shouldShowContent: boolean }) {
            return (
                <GtkNotebook ref={notebookRef}>
                    <GtkNotebookPage tabLabel="Tab">
                        {shouldShowContent ? <GtkLabel ref={contentRef}>Content</GtkLabel> : null}
                    </GtkNotebookPage>
                </GtkNotebook>
            );
        }

        const { rerender } = await render(<App shouldShowContent={false} />);
        const notebook = requireNotebook(notebookRef.current);
        expect(notebook.getNPages()).toBe(0);
        await rerender(<App shouldShowContent={true} />);
        expect(notebookRef.current).toBe(notebook);
        expect(notebook.getNPages()).toBe(1);
        const content = contentRef.current;

        if (content === null) {
            throw new Error("The notebook content was not mounted");
        }

        expect(notebook.getNthPage(0)).toBe(content);
        expect(notebook.getPage(content)).toHaveObjectProperty("tabLabel", "Tab");
    });

    it("applies tabExpand and tabFill page metadata", async () => {
        const page = await renderPage({ tabLabel: "Meta Tab", tabExpand: true, tabFill: false });
        expect(page).toHaveObjectProperty("tabExpand", true);
        expect(page).toHaveObjectProperty("tabFill", false);
    });
});

describe("render - NotebookPage tab name", () => {
    const getTab = (name: string): Gtk.Accessible => screen.getByRole(Gtk.AccessibleRole.TAB, { name });

    it("names each tab by its tabLabel, also after the text changes", async () => {
        const { rerender } = await render(notebookElement(createRef(), vi.fn()));

        for (const label of TAB_LABELS) {
            expect(getTab(label)).toBeVisible();
        }

        const App = ({ label }: { label: string }) => (
            <GtkNotebook>
                <GtkNotebookPage tabLabel={label}>
                    <GtkLabel>Content</GtkLabel>
                </GtkNotebookPage>
            </GtkNotebook>
        );

        await rerender(<App label="Draft" />);
        expect(getTab("Draft")).toBeVisible();
        await rerender(<App label="Report" />);
        expect(getTab("Report")).toBeVisible();
    });

    it("names a tab by its tab widget, and by its tabLabel once the widget is removed", async () => {
        const App = ({ tab }: { tab: string | null }) => (
            <GtkNotebook>
                <GtkNotebookPage tabLabel="Notes" tab={tab === null ? null : <GtkLabel key={tab}>{tab}</GtkLabel>}>
                    <GtkLabel>Content</GtkLabel>
                </GtkNotebookPage>
                <GtkNotebookPage tabLabel="Last">
                    <GtkLabel>Last content</GtkLabel>
                </GtkNotebookPage>
            </GtkNotebook>
        );

        const { rerender } = await render(<App tab="Notes (1)" />);
        expect(getTab("Notes (1)")).toBeVisible();
        await rerender(<App tab="Notes (2)" />);
        expect(getTab("Notes (2)")).toBeVisible();
        await rerender(<App tab={null} />);
        expect(getTab("Notes")).toBeVisible();
    });
});

describe("render - NotebookPage tab", () => {
    it("shows a tab widget in place of the tab label text", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const contentRef = createRef<Gtk.Label>();
        const tabRef = createRef<Gtk.Box>();

        await render(
            <GtkNotebook ref={notebookRef}>
                <GtkNotebookPage tabLabel="Home">
                    <GtkLabel>Home content</GtkLabel>
                </GtkNotebookPage>
                <GtkNotebookPage
                    tab={
                        <GtkBox ref={tabRef}>
                            <GtkLabel>Notes</GtkLabel>
                            <GtkButton iconName="window-close-symbolic" />
                        </GtkBox>
                    }
                >
                    <GtkLabel ref={contentRef}>Notes content</GtkLabel>
                </GtkNotebookPage>
            </GtkNotebook>,
        );

        const notebook = requireNotebook(notebookRef.current);
        const content = requireWidget(contentRef.current);
        expect(notebook.getTabLabel(content)).toBe(tabRef.current);
        expect(notebook.getPage(content)).toHaveObjectProperty("tab", tabRef.current);
        await userEvent.click(screen.getByText("Notes"));
        expect(notebook.getCurrentPage()).toBe(1);
    });

    it("keeps the tab widget while the page's tabLabel text is set and changed", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const contentRef = createRef<Gtk.Label>();
        const tabRef = createRef<Gtk.Label>();

        function App({ label }: { label: string }) {
            return (
                <GtkNotebook ref={notebookRef}>
                    <GtkNotebookPage tabLabel={label} tab={<GtkLabel ref={tabRef}>Widget</GtkLabel>}>
                        <GtkLabel ref={contentRef}>Content</GtkLabel>
                    </GtkNotebookPage>
                </GtkNotebook>
            );
        }

        const { rerender } = await render(<App label="First" />);
        const notebook = requireNotebook(notebookRef.current);
        const content = requireWidget(contentRef.current);
        const tab = requireWidget(tabRef.current);
        expect(notebook.getTabLabel(content)).toBe(tab);
        await rerender(<App label="Second" />);
        expect(notebook.getTabLabel(content)).toBe(tab);
        expect(notebook.getPage(content)).toHaveObjectProperty("tabLabel", "Second");
    });

    it("shows the page's tabLabel text again once its tab widget is removed", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const onNotifyTabLabel = vi.fn();

        function App({ hasWidget }: { hasWidget: boolean }) {
            return (
                <GtkNotebook ref={notebookRef}>
                    <GtkNotebookPage
                        tabLabel="Notes"
                        onNotifyTabLabel={onNotifyTabLabel}
                        tab={hasWidget ? <GtkLabel>Widget</GtkLabel> : null}
                    >
                        <GtkLabel>Content</GtkLabel>
                    </GtkNotebookPage>
                </GtkNotebook>
            );
        }

        const { rerender } = await render(<App hasWidget={true} />);
        const notebook = requireNotebook(notebookRef.current);
        expect(getPageLabels(notebook)).toEqual(["Widget"]);
        await rerender(<App hasWidget={false} />);
        expect(getPageLabels(notebook)).toEqual(["Notes"]);
        expect(onNotifyTabLabel).not.toHaveBeenCalled();
    });

    it("replaces and removes the tab widget", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const contentRef = createRef<Gtk.Label>();
        const tabRef = createRef<Gtk.Label>();

        function App({ tab }: { tab: string | null }) {
            return (
                <GtkNotebook ref={notebookRef}>
                    <GtkNotebookPage
                        tab={
                            tab === null ? null : (
                                <GtkLabel key={tab} ref={tabRef}>
                                    {tab}
                                </GtkLabel>
                            )
                        }
                    >
                        <GtkLabel ref={contentRef}>Content</GtkLabel>
                    </GtkNotebookPage>
                </GtkNotebook>
            );
        }

        const { rerender } = await render(<App tab="First" />);
        const notebook = requireNotebook(notebookRef.current);
        const content = requireWidget(contentRef.current);
        const first = requireWidget(tabRef.current);
        await rerender(<App tab="Second" />);
        const second = requireWidget(tabRef.current);
        expect(notebook.getTabLabel(content)).toBe(second);
        expect(first.getParent()).toBeNull();
        await rerender(<App tab={null} />);
        expect(second.getParent()).toBeNull();
        expect(notebook.getTabLabel(content)).not.toBe(second);
    });

    it("moves the tab widget to the new page when the page's content is replaced", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const boxRef = createRef<Gtk.Box>();
        const tabRef = createRef<Gtk.Label>();

        function App({ isBoxed }: { isBoxed: boolean }) {
            return (
                <GtkNotebook ref={notebookRef}>
                    <GtkNotebookPage tab={<GtkLabel ref={tabRef}>Tab</GtkLabel>}>
                        {isBoxed ? <GtkBox ref={boxRef} /> : <GtkLabel>Content</GtkLabel>}
                    </GtkNotebookPage>
                </GtkNotebook>
            );
        }

        const { rerender } = await render(<App isBoxed={false} />);
        const tab = requireWidget(tabRef.current);
        await rerender(<App isBoxed={true} />);
        const notebook = requireNotebook(notebookRef.current);
        expect(notebook.getNPages()).toBe(1);
        expect(notebook.getTabLabel(requireWidget(boxRef.current))).toBe(tab);
    });
});

describe("removing a notebook whose page has no child yet", () => {
    it("disconnects the handlers of the element its tab holds", async () => {
        const buffer = new Gtk.EntryBuffer();
        const onNotifyText = vi.fn();

        const app = (isShown: boolean) => (
            <GtkBox>
                {isShown && (
                    <GtkNotebook>
                        <GtkNotebookPage tab={<GtkEntry buffer={buffer} onNotifyText={onNotifyText} />} />
                    </GtkNotebook>
                )}
            </GtkBox>
        );

        const { rerender } = await render(app(true));
        await rerender(app(false));

        await act(() => {
            buffer.setText("Removed", -1);
        });

        expect(onNotifyText).not.toHaveBeenCalled();
    });
});

describe("render - Notebook action widgets", () => {
    it("places widgets before and after the tabs via actionStart and actionEnd", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const startRef = createRef<Gtk.Button>();
        const endRef = createRef<Gtk.Button>();

        await render(
            <GtkNotebook
                ref={notebookRef}
                actionStart={<GtkButton ref={startRef} label="Back" />}
                actionEnd={<GtkButton ref={endRef} label="Add" />}
            >
                <GtkNotebookPage tabLabel="Tab">
                    <GtkLabel>Content</GtkLabel>
                </GtkNotebookPage>
            </GtkNotebook>,
        );

        const notebook = requireNotebook(notebookRef.current);
        expect(notebook.getActionWidget(Gtk.PackType.START)).toBe(startRef.current);
        expect(notebook.getActionWidget(Gtk.PackType.END)).toBe(endRef.current);
        expect(screen.getByText("Back")).toAppearBefore(screen.getByText("Tab"));
        expect(screen.getByText("Tab")).toAppearBefore(screen.getByText("Add"));
    });

    it("replaces and removes an action widget", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const actionRef = createRef<Gtk.Button>();

        function App({ action }: { action: string | null }) {
            return (
                <GtkNotebook
                    ref={notebookRef}
                    actionEnd={action === null ? null : <GtkButton key={action} ref={actionRef} label={action} />}
                />
            );
        }

        const { rerender } = await render(<App action="First" />);
        const notebook = requireNotebook(notebookRef.current);
        const first = requireWidget(actionRef.current);
        await rerender(<App action="Second" />);
        const second = requireWidget(actionRef.current);
        expect(notebook.getActionWidget(Gtk.PackType.END)).toBe(second);
        expect(first.getParent()).toBeNull();
        await rerender(<App action={null} />);
        expect(notebook.getActionWidget(Gtk.PackType.END)).toBeNull();
        expect(second.getParent()).toBeNull();
    });

    it("keeps showing the last of several action widgets while the others are removed", async () => {
        const notebookRef = createRef<Gtk.Notebook>();
        const lastRef = createRef<Gtk.Button>();

        function App({ hasFirst }: { hasFirst: boolean }) {
            return (
                <GtkNotebook
                    ref={notebookRef}
                    actionStart={
                        <>
                            {hasFirst && <GtkButton label="First" />}
                            <GtkButton ref={lastRef} label="Last" />
                        </>
                    }
                />
            );
        }

        const { rerender } = await render(<App hasFirst={true} />);
        const notebook = requireNotebook(notebookRef.current);
        const last = requireWidget(lastRef.current);
        await rerender(<App hasFirst={false} />);
        expect(notebook.getActionWidget(Gtk.PackType.START)).toBe(last);
        expect(last).toBeRooted();
    });
});

describe("clicking a notebook tab", () => {
    it("switches to the page whose tab label is clicked", async () => {
        const { notebook, switchPageCalls } = await renderAndClick("Tab two");
        expect(notebook.getCurrentPage()).toBe(1);
        expect(switchPageCalls).toEqual([[expect.anything(), 1, notebook]]);
    });

    it("switches to the page whose tab widget is clicked", async () => {
        const { notebook } = await renderFixture();
        await userEvent.click(screen.getAllByRole(Gtk.AccessibleRole.TAB)[2] as Gtk.Widget);
        expect(notebook.getCurrentPage()).toBe(2);
    });

    it("maps the page behind the clicked tab", async () => {
        await renderAndClick("Tab three");
        expect(screen.getByText("Page 2").getMapped()).toBe(true);
    });

    it("stays on the page a double click opens", async () => {
        const { notebook } = await renderFixture();
        await userEvent.dblClick(screen.getByText("Tab two"));
        expect(notebook.getCurrentPage()).toBe(1);
    });

    it("leaves the page alone when the page content is clicked", async () => {
        const { notebook, switchPageCalls } = await renderAndClick("Page 0");
        expect(notebook.getCurrentPage()).toBe(0);
        expect(switchPageCalls).toEqual([]);
    });
});

describe("clicking a notebook tab nested in another widget", () => {
    it("switches the page of a notebook nested in a row and activates the row", async () => {
        let rowActivationCount = 0;

        const onRowActivated = (): void => {
            rowActivationCount += 1;
        };

        const { notebook } = await renderFixture((book) => (
            <GtkListBox selectionMode={Gtk.SelectionMode.SINGLE} onRowActivated={onRowActivated}>
                <GtkListBoxRow>{book}</GtkListBoxRow>
            </GtkListBox>
        ));

        await userEvent.click(screen.getByText("Tab two"));
        expect(notebook.getCurrentPage()).toBe(1);
        expect(rowActivationCount).toBe(1);
    });

    it("switches the innermost notebook when its tab is nested in another notebook", async () => {
        const outerRef = createRef<Gtk.Notebook>();

        const { notebook } = await renderFixture((book) => (
            <GtkNotebook ref={outerRef}>
                <GtkNotebookPage tabLabel="Outer one">{book}</GtkNotebookPage>
                <GtkNotebookPage tabLabel="Outer two">
                    <GtkLabel>Outer body</GtkLabel>
                </GtkNotebookPage>
            </GtkNotebook>
        ));

        await userEvent.click(screen.getByText("Tab three"));
        expect(notebook.getCurrentPage()).toBe(2);
        expect(outerRef.current?.getCurrentPage()).toBe(0);
    });
});

describe.runIf(future.v3UseGlitter)("a handler that removes the new page of a notebook", () => {
    it("removes the page it switches to", async () => {
        const ref = createRef<Gtk.Notebook>();

        const App = () => {
            const [labels, setLabels] = useState(TAB_LABELS);

            return notebookElement(
                ref,
                (_page, index) => {
                    if (index === 1) {
                        flushSync(() => setLabels(["Tab one", "Tab three"]));
                    }
                },
                labels,
            );
        };

        await render(<App />);
        const notebook = requireNotebook(ref.current);
        await userEvent.click(screen.getByText("Tab two"));
        expect(getPageLabels(notebook)).toEqual(["Tab one", "Tab three"]);
        expect(notebook.getCurrentPage()).toBe(0);
    });

    it.each(["page-added", "switch-page"] as const)("removes the page it adds, on %s", async (signal) => {
        const ref = createRef<Gtk.Notebook>();
        await render(<GtkNotebook ref={ref} />);
        const notebook = requireNotebook(ref.current);
        const changes: [removed: number, added: number][] = [];

        notebook.getPages().connect("items-changed", (_position, removed, added) => {
            changes.push([removed, added]);
        });

        notebook.connect(signal, (_page, index) => {
            notebook.removePage(index);
        });

        await act(() => notebook.appendPage(new Gtk.Label({ label: "New" }), null));
        expect(notebook.getNPages()).toBe(0);

        expect(changes).toEqual([
            [0, 1],
            [1, 0],
        ]);
    });
});
