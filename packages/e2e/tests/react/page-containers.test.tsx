import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwSpinner, AdwTabPage, AdwTabView, AdwViewStack, AdwViewStackPage, AdwViewSwitcher } from "@gtkx/jsx/adw";
import {
    GtkAssistant,
    GtkAssistantPage,
    GtkBox,
    GtkButton,
    GtkLabel,
    GtkNotebook,
    GtkNotebookPage,
    GtkStack,
    GtkStackPage,
    GtkStackSwitcher,
} from "@gtkx/jsx/gtk";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { Activity, createRef, type ReactNode, Suspense, use, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";

type PagesProps = { visible?: string; children: ReactNode };

const TITLES = ["Files", "Services", "History"];

const contentFor = (title: string, children: ReactNode): ReactNode =>
    title === "Services" ? children : <GtkLabel label={`${title} content`} />;

const StackPages = ({ visible, children }: PagesProps) => {
    const [stack, setStack] = useState<Gtk.Stack | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkStackSwitcher stack={stack} />
            <GtkStack ref={setStack} name="pages" visibleChildName={visible}>
                {TITLES.map((title) => (
                    <GtkStackPage key={title} name={title} title={title}>
                        {contentFor(title, children)}
                    </GtkStackPage>
                ))}
            </GtkStack>
        </GtkBox>
    );
};

const ViewStackPages = ({ visible, children }: PagesProps) => {
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <AdwViewSwitcher stack={stack} />
            <AdwViewStack ref={setStack} name="pages" visibleChildName={visible}>
                {TITLES.map((title) => (
                    <AdwViewStackPage key={title} name={title} title={title}>
                        {contentFor(title, children)}
                    </AdwViewStackPage>
                ))}
            </AdwViewStack>
        </GtkBox>
    );
};

const TabPages = ({ children }: PagesProps) => (
    <AdwTabView name="pages">
        {TITLES.map((title) => (
            <AdwTabPage key={title} title={title}>
                {contentFor(title, children)}
            </AdwTabPage>
        ))}
    </AdwTabView>
);

const NotebookPages = ({ children }: PagesProps) => (
    <GtkNotebook name="pages">
        {TITLES.map((title) => (
            <GtkNotebookPage key={title} tab={<GtkButton label={title} />}>
                {contentFor(title, children)}
            </GtkNotebookPage>
        ))}
    </GtkNotebook>
);

const AssistantPages = ({ children }: PagesProps) => (
    <GtkAssistant name="pages">
        {TITLES.map((title) => (
            <GtkAssistantPage key={title} title={title}>
                {contentFor(title, children)}
            </GtkAssistantPage>
        ))}
    </GtkAssistant>
);

const STACKS = [
    { name: "GtkStack", Pages: StackPages },
    { name: "AdwViewStack", Pages: ViewStackPages },
];

const CONTAINERS = [
    ...STACKS,
    { name: "AdwTabView", Pages: TabPages },
    { name: "GtkNotebook", Pages: NotebookPages },
    { name: "GtkAssistant", Pages: AssistantPages },
];

const listPages = (): unknown[] => {
    const container = screen.getByName("pages");

    if (!(
        container instanceof Gtk.Stack ||
        container instanceof Adw.ViewStack ||
        container instanceof Adw.TabView ||
        container instanceof Gtk.Notebook ||
        container instanceof Gtk.Assistant
    )) {
        throw new Error("Expected a container with pages");
    }

    const pages = container.getPages();

    return Array.from({ length: pages.getNItems() }, (_, index) => pages.getItem(index));
};

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

describe.runIf(future.v3PageContainers).each(CONTAINERS)("a page of $name with a container", ({ Pages }) => {
    it.each<[string, ReactNode]>([
        ["another widget", <AdwSpinner key="content" />],
        ["nothing", null],
        ["content with visible={false}", <GtkButton key="content" visible={false} />],
        [
            "content in a hidden Activity",
            <Activity key="content" mode="hidden">
                <GtkButton />
            </Activity>,
        ],
    ])("stays when its content replaces %s", async (_replaced, content) => {
        const label = createRef<Gtk.Label>();
        const { rerender } = await render(<Pages>{content}</Pages>);
        const pages = listPages();
        expect(pages).toHaveLength(TITLES.length);

        await rerender(
            <Pages>
                <GtkLabel ref={label} label="Services content" />
            </Pages>,
        );

        expect(label.current).toBeRooted();
        expect(listPages()).toEqual(pages);
    });
});

describe.runIf(future.v3PageContainers).each(STACKS)("the pages of $name with containers", ({ Pages }) => {
    it("keep the focus on a tab while content loads in an earlier page", async () => {
        const { promise, resolve } = Promise.withResolvers<string>();
        const label = createRef<Gtk.Label>();
        const Content = () => <GtkLabel ref={label} label={use(promise)} />;

        await render(
            <Pages>
                <Suspense fallback={<AdwSpinner />}>
                    <Content />
                </Suspense>
            </Pages>,
        );

        const tab = screen.getByRole(Gtk.AccessibleRole.TAB, { name: "History" });
        await act(() => tab.grabFocus());
        resolve("Services content");

        await waitFor(() => {
            expect(label.current).toBeRooted();
        });

        expect(screen.getByRole(Gtk.AccessibleRole.TAB, { name: "History" })).toBe(tab);
        expect(tab).toHaveFocus();
    });

    it("show the page that visibleChildName names before it has content", async () => {
        const stderr = observeStderr();
        const { rerender } = await render(<Pages visible="Services">{null}</Pages>);
        expect(screen.getByName("pages")).toHaveObjectProperty("visibleChildName", "Services");

        await rerender(
            <Pages visible="Services">
                <GtkLabel label="Services content" />
            </Pages>,
        );

        expect(screen.getByText("Services content")).toBeVisible();
        expect(stderr).not.toHaveBeenCalled();
    });

    it("hold their content in the container that the stack shows", async () => {
        await render(
            <Pages visible="Services">
                <GtkLabel label="Services content" />
            </Pages>,
        );

        const container = screen.getByText("Services content").getParent();
        expect(container).toBeInstanceOf(Adw.Bin);
        expect(screen.getByName("pages")).toHaveObjectProperty("visibleChild", container);
    });
});

describe.runIf(future.v3PageContainers)("a page with a container that the user dragged", () => {
    it("keeps its place in an AdwTabView when its content changes", async () => {
        const view = createRef<Adw.TabView>();

        const app = (content: ReactNode) => (
            <AdwTabView ref={view}>
                {TITLES.map((title) => (
                    <AdwTabPage key={title} title={title}>
                        {contentFor(title, content)}
                    </AdwTabPage>
                ))}
            </AdwTabView>
        );

        const { rerender } = await render(app(<AdwSpinner />));
        const page = view.current?.getNthPage(1);
        await act(() => page && view.current?.reorderLast(page));
        await rerender(app(<GtkLabel label="Services content" />));
        expect(view.current?.getNthPage(2)).toBe(page);
    });

    it("keeps its place and the focus of its tab in a GtkNotebook when its content changes", async () => {
        const notebook = createRef<Gtk.Notebook>();

        const app = (content: ReactNode) => (
            <GtkNotebook ref={notebook}>
                {TITLES.map((title) => (
                    <GtkNotebookPage key={title} tab={<GtkButton label={title} />}>
                        {contentFor(title, content)}
                    </GtkNotebookPage>
                ))}
            </GtkNotebook>
        );

        const { rerender } = await render(app(<AdwSpinner />));
        const child = notebook.current?.getNthPage(1);
        const tab = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Services" });

        await act(() => {
            if (child) {
                notebook.current?.reorderChild(child, 2);
            }

            tab.grabFocus();
        });

        await rerender(app(<GtkLabel label="Services content" />));
        expect(notebook.current?.getNthPage(2)).toBe(child);
        expect(tab).toHaveFocus();
    });
});
