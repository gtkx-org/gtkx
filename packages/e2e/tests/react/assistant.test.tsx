import type { RefObject } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkAssistant, GtkAssistantPage, GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { render, screen, userEvent } from "@gtkx/testing";
import { renderChildren } from "@gtkx/testing/internal";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const requireWidget = <T extends Gtk.Widget>(widget: T | null): T => {
    if (widget === null) {
        throw new Error("The widget was not mounted");
    }

    return widget;
};

const getPageTitles = (assistant: Gtk.Assistant): (string | null)[] =>
    Array.from({ length: assistant.getNPages() }, (_, index) =>
        assistant.getPageTitle(requireWidget(assistant.getNthPage(index))),
    );

const getCurrentTitle = (assistant: Gtk.Assistant): string | null =>
    assistant.getPageTitle(requireWidget(assistant.getNthPage(assistant.getCurrentPage())));

const buildTitledAssistant = (ref: RefObject<Gtk.Assistant | null>) => (titles: string[]) =>
    createPortal(
        <GtkAssistant ref={ref}>
            {titles.map((title) => (
                <GtkAssistantPage key={title} title={title} complete>
                    <GtkLabel label={`${title} step`} />
                </GtkAssistantPage>
            ))}
        </GtkAssistant>,
        rootElement,
    );

const clickButton = async (name: string): Promise<void> => {
    await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name }));
};

describe("render - Assistant", () => {
    it("takes a page element", async () => {
        const ref = createRef<Gtk.Assistant>();
        const content = createRef<Gtk.Label>();

        await render(
            createPortal(
                <GtkAssistant ref={ref}>
                    <GtkAssistantPage title="Welcome">
                        <GtkLabel ref={content} label="First step" />
                    </GtkAssistantPage>
                </GtkAssistant>,
                rootElement,
            ),
        );

        const assistant = requireWidget(ref.current);
        expect(assistant.getNPages()).toBe(1);
        expect(assistant.getNthPage(0)).toBe(content.current);
        expect(getPageTitles(assistant)).toEqual(["Welcome"]);
    });

    it("makes a plain child a page", async () => {
        const ref = createRef<Gtk.Assistant>();
        const content = createRef<Gtk.Label>();

        await render(
            createPortal(
                <GtkAssistant ref={ref}>
                    <GtkLabel ref={content} label="First step" />
                </GtkAssistant>,
                rootElement,
            ),
        );

        const assistant = requireWidget(ref.current);
        expect(assistant.getNPages()).toBe(1);
        expect(assistant.getNthPage(0)).toBe(content.current);
        expect(await screen.findByText("First step")).toBeVisible();
    });

    it("sets the page type and completeness on the page", async () => {
        const ref = createRef<Gtk.Assistant>();
        const content = createRef<Gtk.Label>();

        await render(
            createPortal(
                <GtkAssistant ref={ref}>
                    <GtkAssistantPage title="Confirm" pageType={Gtk.AssistantPageType.CONFIRM} complete>
                        <GtkLabel ref={content} label="Apply the changes?" />
                    </GtkAssistantPage>
                </GtkAssistant>,
                rootElement,
            ),
        );

        const assistant = requireWidget(ref.current);
        const label = requireWidget(content.current);
        expect(assistant.getPageType(label)).toBe(Gtk.AssistantPageType.CONFIRM);
        expect(assistant.getPageComplete(label)).toBe(true);
    });

    it("updates the props of the live page", async () => {
        const ref = createRef<Gtk.Assistant>();
        const content = createRef<Gtk.Label>();

        function App({ title }: { title: string }) {
            return createPortal(
                <GtkAssistant ref={ref}>
                    <GtkAssistantPage title={title}>
                        <GtkLabel ref={content} label="Content" />
                    </GtkAssistantPage>
                </GtkAssistant>,
                rootElement,
            );
        }

        const { rerender } = await render(<App title="Initial" />);
        const assistant = requireWidget(ref.current);
        const page = assistant.getPage(requireWidget(content.current));
        await rerender(<App title="Updated" />);

        expect(assistant.getPage(requireWidget(content.current))).toBe(page);
        expect(page).toHaveObjectProperty("title", "Updated");
    });

    it("enables Next once the page is complete", async () => {
        function App({ isComplete }: { isComplete: boolean }) {
            return createPortal(
                <GtkAssistant>
                    <GtkAssistantPage title="Details" complete={isComplete}>
                        <GtkLabel label="Fill in the details" />
                    </GtkAssistantPage>
                    <GtkAssistantPage title="Confirm" pageType={Gtk.AssistantPageType.CONFIRM} complete>
                        <GtkLabel label="Apply the changes?" />
                    </GtkAssistantPage>
                </GtkAssistant>,
                rootElement,
            );
        }

        const { rerender } = await render(<App isComplete={false} />);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Next" })).not.toBeEnabled();
        await rerender(<App isComplete={true} />);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Next" })).toBeEnabled();
    });

    describe("signals", () => {
        const renderFlow = async () => {
            const ref = createRef<Gtk.Assistant>();
            const confirm = createRef<Gtk.Label>();
            const onPrepare = vi.fn();
            const onApply = vi.fn();
            const onClose = vi.fn();
            const onCancel = vi.fn();

            await render(
                createPortal(
                    <GtkAssistant
                        ref={ref}
                        onPrepare={onPrepare}
                        onApply={onApply}
                        onClose={onClose}
                        onCancel={onCancel}
                    >
                        <GtkAssistantPage title="Welcome" pageType={Gtk.AssistantPageType.INTRO} complete>
                            <GtkLabel label="Welcome step" />
                        </GtkAssistantPage>
                        <GtkAssistantPage title="Confirm" pageType={Gtk.AssistantPageType.CONFIRM} complete>
                            <GtkLabel ref={confirm} label="Confirm step" />
                        </GtkAssistantPage>
                    </GtkAssistant>,
                    rootElement,
                ),
            );

            return { assistant: requireWidget(ref.current), confirm, onPrepare, onApply, onClose, onCancel };
        };

        it("prepares the page Next moves to, and applies and closes from a confirmation page", async () => {
            const { assistant, confirm, onPrepare, onApply, onClose } = await renderFlow();

            await clickButton("Next");
            expect(onPrepare).toHaveBeenLastCalledWith(confirm.current, assistant);
            expect(getCurrentTitle(assistant)).toBe("Confirm");
            await clickButton("Apply");
            expect(onApply).toHaveBeenCalledOnce();
            expect(onClose).toHaveBeenCalledOnce();
        });

        it("emits cancel from its Cancel button", async () => {
            const { onCancel } = await renderFlow();

            await clickButton("Cancel");
            expect(onCancel).toHaveBeenCalledOnce();
        });
    });

    describe("page management", () => {
        it("inserts a page before existing pages", async () => {
            const ref = createRef<Gtk.Assistant>();
            const { rerender } = await renderChildren(["First", "Last"], buildTitledAssistant(ref));
            const assistant = requireWidget(ref.current);
            await rerender(["First", "Middle", "Last"]);

            expect(ref.current).toBe(assistant);
            expect(getPageTitles(assistant)).toEqual(["First", "Middle", "Last"]);
        });

        it("keeps the current page when a page is inserted before it", async () => {
            const ref = createRef<Gtk.Assistant>();
            const { rerender } = await renderChildren(["Second", "Third"], buildTitledAssistant(ref));
            const assistant = requireWidget(ref.current);
            await clickButton("Next");
            await rerender(["First", "Second", "Third"]);

            expect(getPageTitles(assistant)).toEqual(["First", "Second", "Third"]);
            expect(getCurrentTitle(assistant)).toBe("Third");
        });

        it("removes a page", async () => {
            const ref = createRef<Gtk.Assistant>();
            const { rerender } = await renderChildren(["A", "B", "C"], buildTitledAssistant(ref));
            const assistant = requireWidget(ref.current);
            await rerender(["A", "C"]);

            expect(getPageTitles(assistant)).toEqual(["A", "C"]);
            expect(screen.queryByText("B step")).toBeNull();
        });

        it("removes the current page without a critical", async () => {
            const ref = createRef<Gtk.Assistant>();
            const { rerender } = await renderChildren(["A", "B", "C"], buildTitledAssistant(ref));
            const assistant = requireWidget(ref.current);
            await clickButton("Next");

            const criticals = await collectCriticals(() => rerender(["A", "C"]));

            expect(criticals).toEqual([]);
            expect(getPageTitles(assistant)).toEqual(["A", "C"]);
        });

        it("reorders pages by key", async () => {
            const ref = createRef<Gtk.Assistant>();
            const { rerender } = await renderChildren(["First", "Second", "Third"], buildTitledAssistant(ref));
            const assistant = requireWidget(ref.current);

            const criticals = await collectCriticals(() => rerender(["Third", "First", "Second"]));

            expect(criticals).toEqual([]);
            expect(getPageTitles(assistant)).toEqual(["Third", "First", "Second"]);
        });

        it("keeps the page order when a page's root widget is replaced", async () => {
            const ref = createRef<Gtk.Assistant>();
            const middle = createRef<Gtk.Box>();

            function App({ isBoxed }: { isBoxed: boolean }) {
                return createPortal(
                    <GtkAssistant ref={ref}>
                        <GtkAssistantPage title="A">
                            <GtkLabel label="A step" />
                        </GtkAssistantPage>
                        <GtkAssistantPage title="B">
                            {isBoxed ? <GtkBox ref={middle} /> : <GtkLabel label="B step" />}
                        </GtkAssistantPage>
                        <GtkAssistantPage title="C">
                            <GtkLabel label="C step" />
                        </GtkAssistantPage>
                    </GtkAssistant>,
                    rootElement,
                );
            }

            const { rerender } = await render(<App isBoxed={false} />);
            await rerender(<App isBoxed={true} />);
            const assistant = requireWidget(ref.current);

            expect(assistant.getNthPage(1)).toBe(middle.current);
            expect(getPageTitles(assistant)).toEqual(["A", "B", "C"]);
        });

        it("unmounts without a critical or preparing another page", async () => {
            const onPrepare = vi.fn();
            const { unmount } = await render(
                createPortal(
                    <GtkAssistant onPrepare={onPrepare}>
                        {["A", "B", "C"].map((title) => (
                            <GtkAssistantPage key={title} title={title} complete>
                                <GtkLabel label={`${title} step`} />
                            </GtkAssistantPage>
                        ))}
                    </GtkAssistant>,
                    rootElement,
                ),
            );
            await clickButton("Next");
            onPrepare.mockClear();

            const criticals = await collectCriticals(unmount);

            expect(criticals).toEqual([]);
            expect(onPrepare).not.toHaveBeenCalled();
        });
    });
});
