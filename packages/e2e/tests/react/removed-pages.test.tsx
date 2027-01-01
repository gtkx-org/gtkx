import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import { ListView } from "@gtkx/components";
import * as Adw from "@gtkx/gi/adw";
import { AdwNavigationPage, AdwNavigationView } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { act, render, type RenderOptions, screen, waitFor } from "@gtkx/testing";
import { Activity, createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const ITEMS = [{ id: "milk", value: "Buy milk" }];
const ANIMATED: RenderOptions = { areAnimationsEnabled: true };

const renderPage = (title: string, content: ReactNode = <GtkLabel label={`${title} content`} />): ReactNode => (
    <AdwNavigationPage key={title} tag={title} title={title}>
        {content}
    </AdwNavigationPage>
);

const requireView = ({ current }: { current: Adw.NavigationView | null }): Adw.NavigationView => {
    if (current === null) {
        throw new Error("The navigation view was not mounted");
    }

    return current;
};

const renderView = async (titles: string[], options?: RenderOptions) => {
    const ref = createRef<Adw.NavigationView>();
    const ui = (children: ReactNode): ReactNode => <AdwNavigationView ref={ref}>{children}</AdwNavigationView>;
    const { rerender } = await render(ui(titles.map((title) => renderPage(title))), options);
    const view = requireView(ref);

    await act(() => {
        view.replaceWithTags(titles);
    });

    return { view, rerender: (children: ReactNode) => rerender(ui(children)) };
};

const getStackTitles = (view: Adw.NavigationView): string[] =>
    [...view.getNavigationStack()].map((page) => (page instanceof Adw.NavigationPage ? page.getTitle() : ""));

const getTitles = (view: Adw.NavigationView): string[] =>
    [...view.observeChildren()].flatMap((page) => (page instanceof Adw.NavigationPage ? [page.getTitle()] : []));

describe("an AdwNavigationPage that is no longer rendered", () => {
    it("gives way to the page below when it is visible", async () => {
        const { view, rerender } = await renderView(["Notes", "Note"]);
        await rerender(renderPage("Notes"));
        expect(getStackTitles(view)).toEqual(["Notes"]);
        await waitFor(() => expect(getTitles(view)).toEqual(["Notes"]));
        expect(screen.getByText("Notes content")).toBeVisible();
    });

    it("leaves the stack when it is below the visible page", async () => {
        const { view, rerender } = await renderView(["Notes", "Note", "Photo"]);
        await rerender([renderPage("Notes"), renderPage("Photo")]);
        expect(getTitles(view)).toEqual(["Notes", "Photo"]);
        await act(() => void view.pop());
        expect(view.getVisiblePage()?.getTitle()).toBe("Notes");
    });

    it("leaves the stack together with the page below it", async () => {
        const { view, rerender } = await renderView(["Notes", "Note", "Photo"]);
        await rerender(renderPage("Notes"));
        expect(getStackTitles(view)).toEqual(["Notes"]);
        await waitFor(() => expect(getTitles(view)).toEqual(["Notes"]));
    });

    it("gives way to the first page that is still rendered when it is alone in the stack", async () => {
        const { view, rerender } = await renderView(["Welcome"]);
        await rerender([renderPage("Notes"), renderPage("Note")]);
        expect(getStackTitles(view)).toEqual(["Notes"]);
        expect(screen.getByText("Notes content")).toBeVisible();
    });

    it("leaves the view empty when no other page is rendered", async () => {
        const { view, rerender } = await renderView(["Notes"]);
        await rerender(null);
        expect(getTitles(view)).toEqual([]);
        await rerender(renderPage("Note"));
        expect(getStackTitles(view)).toEqual(["Note"]);
    });

    it("keeps its content until the animation has moved it out", async () => {
        const list = <ListView items={ITEMS} renderItem={({ item }) => <GtkLabel label={item} />} />;
        const { view, rerender } = await renderView(["Notes", "Note"], ANIMATED);
        await rerender([renderPage("Notes"), renderPage("Note", list)]);
        const label = await screen.findByText("Buy milk");
        const page = view.getVisiblePage();
        await rerender(renderPage("Notes"));
        expect(getStackTitles(view)).toEqual(["Notes"]);
        expect(page?.getParent()).toBe(view);
        expect(label.isAncestor(view)).toBe(true);
        await waitFor(() => expect(page?.getParent()).toBeNull());
        await waitFor(() => expect(label.getRoot()).toBeNull());
    });

    it("finishes its animation when the app stops rendering it from onPopped", async () => {
        const ref = createRef<Adw.NavigationView>();

        const App = (): ReactNode => {
            const [isOpen, setIsOpen] = useState(true);

            return (
                <AdwNavigationView ref={ref}>
                    {renderPage("Notes")}
                    {isOpen && (
                        <AdwNavigationPage tag="Note" title="Note" onPopped={() => setIsOpen(false)}>
                            <GtkLabel label="Note content" />
                        </AdwNavigationPage>
                    )}
                </AdwNavigationView>
            );
        };

        await render(<App />, ANIMATED);
        const view = requireView(ref);
        await act(() => void view.replaceWithTags(["Notes", "Note"]));
        const page = view.getVisiblePage();
        const label = screen.getByText("Note content");
        await act(() => void view.pop());
        expect(page?.getParent()).toBe(view);
        expect(label.isAncestor(view)).toBe(true);
        await waitFor(() => expect(getTitles(view)).toEqual(["Notes"]));
        await waitFor(() => expect(label.getRoot()).toBeNull());
    });

    it("gives the focus back to the page below", async () => {
        const [first, open, close] = [createRef<Gtk.Button>(), createRef<Gtk.Button>(), createRef<Gtk.Button>()];

        const notes = renderPage(
            "Notes",
            <GtkBox>
                <GtkButton ref={first} label="First" />
                <GtkButton ref={open} label="Open" />
            </GtkBox>,
        );

        const { view, rerender } = await renderView([], ANIMATED);
        await rerender([notes, renderPage("Note", <GtkButton ref={close} label="Close" />)]);
        await act(() => void open.current?.grabFocus());
        await act(() => void view.pushByTag("Note"));
        await act(() => void close.current?.grabFocus());
        await rerender(notes);
        expect(view.getRoot()?.getFocus()).toBe(open.current);
    });

    it("can be rendered again while its animation runs", async () => {
        const { view, rerender } = await renderView(["Notes", "Note"], ANIMATED);

        const criticals = await collectCriticals(async () => {
            await rerender(renderPage("Notes"));
            await rerender([renderPage("Notes"), renderPage("Note")]);
            await act(() => void view.pushByTag("Note"));
        });

        expect(getStackTitles(view)).toEqual(["Notes", "Note"]);
        expect(criticals).toEqual([]);
    });

    it("does not call onPopped", async () => {
        const onPopped = vi.fn();
        const ref = createRef<Adw.NavigationView>();

        const ui = (titles: string[]): ReactNode => (
            <AdwNavigationView ref={ref} onPopped={onPopped}>
                {titles.map((title) => (
                    <AdwNavigationPage key={title} tag={title} title={title} onPopped={onPopped}>
                        <GtkLabel />
                    </AdwNavigationPage>
                ))}
            </AdwNavigationView>
        );

        const { rerender } = await render(ui(["Notes", "Note", "Photo"]));
        const view = requireView(ref);
        await act(() => void view.replaceWithTags(["Notes", "Note", "Photo"]));
        await rerender(ui(["Notes"]));
        await waitFor(() => expect(getTitles(view)).toEqual(["Notes"]));
        expect(onPopped).not.toHaveBeenCalled();
    });

    it("leaves the pages alone that the app pushed itself", async () => {
        const { view, rerender } = await renderView(["Notes", "Note"]);
        await act(() => void view.push(new Adw.NavigationPage({ title: "Pushed", child: new Adw.Bin() })));
        await rerender(renderPage("Notes"));
        expect(getStackTitles(view)).toEqual(["Notes", "Pushed"]);
    });
});

describe("an AdwNavigationPage that an Activity hides", () => {
    it("shows the content of its list again", async () => {
        const list = <ListView items={ITEMS} renderItem={({ item }) => <GtkLabel label={item} />} />;

        const ui = (mode: "visible" | "hidden"): ReactNode => (
            <AdwNavigationView>
                <Activity mode={mode}>{renderPage("Notes", list)}</Activity>
            </AdwNavigationView>
        );

        const { rerender } = await render(ui("visible"));
        await screen.findByText("Buy milk");
        await rerender(ui("hidden"));
        await rerender(ui("visible"));
        expect(await screen.findByText("Buy milk")).toBeVisible();
    });
});
