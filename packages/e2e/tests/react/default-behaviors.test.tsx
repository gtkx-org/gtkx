import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwAlertDialog,
    AdwBin,
    AdwBottomSheet,
    AdwClamp,
    AdwClampScrollable,
    AdwHeaderBar,
    AdwEntryRow,
    AdwLayout,
    AdwMultiLayoutView,
    AdwNavigationPage,
    AdwNavigationSplitView,
    AdwOverlaySplitView,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesWindow,
    AdwShortcutsDialog,
    AdwShortcutsItem,
    AdwShortcutsSection,
    AdwSplitButton,
    AdwStatusPage,
    AdwTabOverview,
    AdwTabPage,
    AdwTabView,
    AdwToastOverlay,
    AdwToggle,
    AdwToggleGroup,
    AdwToolbarView,
    AdwViewStack,
    AdwViewStackPage,
    AdwWrapBox,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import {
    GtkActionBar,
    GtkAspectFrame,
    GtkAssistant,
    GtkAssistantPage,
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkCustomSorter,
    GtkDrawingArea,
    GtkDropTarget,
    type GtkDropTargetProps,
    GtkEventControllerKey,
    GtkExpander,
    GtkFixed,
    GtkFixedLayoutChild,
    GtkFlowBox,
    GtkFlowBoxChild,
    GtkFrame,
    GtkGraphicsOffload,
    GtkGrid,
    GtkGridLayoutChild,
    GtkIMMulticontext,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkListView,
    GtkMediaFile,
    GtkMenuButton,
    GtkNoSelection,
    GtkNotebook,
    GtkNotebookPage,
    GtkPopover,
    GtkPopoverBin,
    GtkRevealer,
    GtkScrolledWindow,
    GtkSearchBar,
    GtkSearchEntry,
    GtkShortcutsGroup,
    GtkShortcutsSection,
    GtkShortcutsShortcut,
    GtkShortcutsWindow,
    GtkStack,
    GtkStackPage,
    GtkStringList,
    GtkTextView,
    GtkTreeExpander,
    GtkVideo,
    GtkViewport,
    GtkWindow,
    GtkWindowHandle,
} from "@gtkx/jsx/gtk";
import { createElementComponent, rootElement } from "@gtkx/react";
import { registerClass, typeFromName } from "@gtkx/runtime";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRef, Suspense, use, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { ItemFactory } from "../helpers/list-view-render.js";

const containers: { name: string; wrap: (child: ReactNode) => ReactNode }[] = [
    { name: "AdwAlertDialog", wrap: (child) => <AdwAlertDialog heading="Extra child">{child}</AdwAlertDialog> },
    { name: "AdwBin", wrap: (child) => <AdwBin>{child}</AdwBin> },
    { name: "AdwClamp", wrap: (child) => <AdwClamp>{child}</AdwClamp> },
    { name: "AdwSplitButton", wrap: (child) => <AdwSplitButton>{child}</AdwSplitButton> },
    { name: "AdwStatusPage", wrap: (child) => <AdwStatusPage>{child}</AdwStatusPage> },
    { name: "AdwTabOverview", wrap: (child) => <AdwTabOverview>{child}</AdwTabOverview> },
    { name: "AdwToastOverlay", wrap: (child) => <AdwToastOverlay>{child}</AdwToastOverlay> },
    {
        name: "AdwToggle",
        wrap: (child) => (
            <AdwToggleGroup>
                <AdwToggle>{child}</AdwToggle>
            </AdwToggleGroup>
        ),
    },
    { name: "GtkAspectFrame", wrap: (child) => <GtkAspectFrame>{child}</GtkAspectFrame> },
    { name: "GtkButton", wrap: (child) => <GtkButton>{child}</GtkButton> },
    { name: "GtkCheckButton", wrap: (child) => <GtkCheckButton>{child}</GtkCheckButton> },
    { name: "GtkExpander", wrap: (child) => <GtkExpander expanded>{child}</GtkExpander> },
    { name: "GtkFrame", wrap: (child) => <GtkFrame>{child}</GtkFrame> },
    {
        name: "GtkFlowBoxChild",
        wrap: (child) => (
            <GtkFlowBox>
                <GtkFlowBoxChild>{child}</GtkFlowBoxChild>
            </GtkFlowBox>
        ),
    },
    {
        name: "GtkListBoxRow",
        wrap: (child) => (
            <GtkListBox>
                <GtkListBoxRow>{child}</GtkListBoxRow>
            </GtkListBox>
        ),
    },
    { name: "GtkMenuButton", wrap: (child) => <GtkMenuButton>{child}</GtkMenuButton> },
    { name: "GtkPopover", wrap: (child) => <GtkMenuButton popover={<GtkPopover>{child}</GtkPopover>} /> },
    { name: "GtkPopoverBin", wrap: (child) => <GtkPopoverBin>{child}</GtkPopoverBin> },
    { name: "GtkGraphicsOffload", wrap: (child) => <GtkGraphicsOffload>{child}</GtkGraphicsOffload> },
    { name: "GtkRevealer", wrap: (child) => <GtkRevealer revealChild>{child}</GtkRevealer> },
    { name: "GtkSearchBar", wrap: (child) => <GtkSearchBar searchModeEnabled>{child}</GtkSearchBar> },
    { name: "GtkScrolledWindow", wrap: (child) => <GtkScrolledWindow>{child}</GtkScrolledWindow> },
    { name: "GtkTreeExpander", wrap: (child) => <GtkTreeExpander>{child}</GtkTreeExpander> },
    { name: "GtkViewport", wrap: (child) => <GtkViewport>{child}</GtkViewport> },
    { name: "GtkWindowHandle", wrap: (child) => <GtkWindowHandle>{child}</GtkWindowHandle> },
    { name: "AdwBottomSheet", wrap: (child) => <AdwBottomSheet>{child}</AdwBottomSheet> },
    { name: "AdwOverlaySplitView", wrap: (child) => <AdwOverlaySplitView>{child}</AdwOverlaySplitView> },
    { name: "AdwWindow", wrap: (child) => <AdwWindow title="Content host">{child}</AdwWindow> },
];

const shortcutsLevels: {
    name: string;
    wrap: (children: ReactNode) => ReactNode;
    child: (name: string) => ReactNode;
}[] = [
    {
        name: "a shortcuts window",
        wrap: (children) => <GtkShortcutsWindow>{children}</GtkShortcutsWindow>,
        child: (name) => <GtkShortcutsSection key={name} sectionName={name} title={name} />,
    },
    {
        name: "a shortcuts section",
        wrap: (children) => (
            <GtkShortcutsWindow>
                <GtkShortcutsSection sectionName="editing" title="Editing">
                    {children}
                </GtkShortcutsSection>
            </GtkShortcutsWindow>
        ),
        child: (name) => <GtkShortcutsGroup key={name} title={name} />,
    },
    {
        name: "a shortcuts group",
        wrap: (children) => (
            <GtkShortcutsWindow>
                <GtkShortcutsSection sectionName="editing" title="Editing">
                    <GtkShortcutsGroup title="Clipboard">{children}</GtkShortcutsGroup>
                </GtkShortcutsSection>
            </GtkShortcutsWindow>
        ),
        child: (name) => <GtkShortcutsShortcut key={name} accelerator="<Control>c" title={name} />,
    },
];

const pageContainers: { name: string; wrap: (child: ReactNode) => ReactNode }[] = [
    {
        name: "AdwLayout",
        wrap: (child) => (
            <AdwMultiLayoutView>
                <AdwLayout name="layout">{child}</AdwLayout>
            </AdwMultiLayoutView>
        ),
    },
    {
        name: "AdwTabPage",
        wrap: (child) => (
            <AdwTabView>
                <AdwTabPage title="Page">{child}</AdwTabPage>
            </AdwTabView>
        ),
    },
    {
        name: "AdwViewStackPage",
        wrap: (child) => (
            <AdwViewStack>
                <AdwViewStackPage name="page">{child}</AdwViewStackPage>
            </AdwViewStack>
        ),
    },
    {
        name: "GtkAssistantPage",
        wrap: (child) => (
            <GtkAssistant>
                <GtkAssistantPage title="Page">{child}</GtkAssistantPage>
            </GtkAssistant>
        ),
    },
    {
        name: "GtkFixedLayoutChild",
        wrap: (child) => (
            <GtkFixed>
                <GtkFixedLayoutChild>{child}</GtkFixedLayoutChild>
            </GtkFixed>
        ),
    },
    {
        name: "GtkGridLayoutChild",
        wrap: (child) => (
            <GtkGrid>
                <GtkGridLayoutChild column={0} row={0}>
                    {child}
                </GtkGridLayoutChild>
            </GtkGrid>
        ),
    },
    {
        name: "GtkNotebookPage",
        wrap: (child) => (
            <GtkNotebook>
                <GtkNotebookPage tabLabel="Page">{child}</GtkNotebookPage>
            </GtkNotebook>
        ),
    },
    {
        name: "GtkStackPage",
        wrap: (child) => (
            <GtkStack>
                <GtkStackPage name="page">{child}</GtkStackPage>
            </GtkStack>
        ),
    },
];

const builtinContainers = containers.filter(({ name }) => name !== "GtkAspectFrame");

const untyped = (props: Record<string, unknown>): Record<string, unknown> => props;

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

describe("default child adapters", () => {
    it.each(containers)("attaches, updates and removes $name content", async ({ wrap }) => {
        const ref = createRef<Gtk.Label>();
        const { rerender, unmount } = await render(wrap(<GtkLabel ref={ref}>Initial</GtkLabel>));
        const label = ref.current;
        expect(label?.getParent()).not.toBeNull();
        await rerender(wrap(<GtkLabel ref={ref}>Updated</GtkLabel>));
        expect(ref.current).toBe(label);
        expect(label?.getLabel()).toBe("Updated");
        await rerender(wrap(null));
        expect(ref.current).toBeNull();
        expect(label?.getRoot()).toBeNull();
        await unmount();
    });

    it.each(containers)("restores $name content after its Suspense fallback", async ({ wrap }) => {
        const content = createRef<Gtk.Label>();
        const fallback = createRef<Gtk.Label>();
        const { promise, resolve } = Promise.withResolvers<void>();

        const Content = ({ isLoading }: { isLoading: boolean }) => {
            if (isLoading) {
                use(promise);
            }

            return <GtkLabel ref={content}>Content</GtkLabel>;
        };

        const view = (isLoading: boolean) =>
            wrap(
                <Suspense fallback={<GtkLabel ref={fallback}>Loading</GtkLabel>}>
                    <Content isLoading={isLoading} />
                </Suspense>,
            );

        const { rerender } = await render(view(false));
        const label = content.current;
        const stderr = observeStderr();
        await rerender(view(true));
        expect(fallback.current?.getParent()).not.toBeNull();
        resolve();
        await waitFor(() => expect(fallback.current).toBeNull());
        expect(content.current).toBe(label);
        expect(label?.getParent()).not.toBeNull();
        expect(label?.getVisible()).toBe(true);
        expect(stderr).not.toHaveBeenCalled();
    });

    it.each(containers)("unparents replaced $name content while JavaScript holds its parent", async ({ wrap }) => {
        const first = createRef<Gtk.Label>();

        const view = (isFirst: boolean) =>
            wrap(isFirst ? <GtkLabel key="first" ref={first} /> : <GtkLabel key="second" />);

        const { rerender } = await render(view(true));
        const label = first.current;
        const parent = label?.getParent();
        await rerender(view(false));
        expect(parent).toBeInstanceOf(Gtk.Widget);
        expect(label?.getParent()).toBeNull();
    });

    it("unparents removed menu button content that its label replaced while JavaScript holds its parent", async () => {
        const content = createRef<Gtk.Label>();

        const view = (label: string | undefined, hasContent: boolean) => (
            <GtkMenuButton label={label}>{hasContent && <GtkLabel ref={content} />}</GtkMenuButton>
        );

        const { rerender } = await render(view(undefined, true));
        const label = content.current;
        const parent = label?.getParent();
        await rerender(view("Open", true));
        await rerender(view("Open", false));
        expect(parent).toBeInstanceOf(Gtk.Widget);
        expect(label?.getParent()).toBeNull();
    });

    it.each(containers)(
        "restores $name content after its Suspense fallback while JavaScript holds its parent",
        async ({ wrap }) => {
            const content = createRef<Gtk.Label>();
            const fallback = createRef<Gtk.Label>();
            const { promise, resolve } = Promise.withResolvers<void>();

            const Content = ({ isLoading }: { isLoading: boolean }) => {
                if (isLoading) {
                    use(promise);
                }

                return <GtkLabel ref={content}>Content</GtkLabel>;
            };

            const view = (isLoading: boolean) =>
                wrap(
                    <Suspense fallback={<GtkLabel ref={fallback}>Loading</GtkLabel>}>
                        <Content isLoading={isLoading} />
                    </Suspense>,
                );

            const { rerender } = await render(view(false));
            const label = content.current;
            const parent = label?.getParent();

            const criticals = await collectCriticals(async () => {
                await rerender(view(true));
                resolve();
                await waitFor(() => expect(fallback.current).toBeNull());
            });

            expect(parent).toBeInstanceOf(Gtk.Widget);
            expect(criticals).toEqual([]);
        },
    );

    it.each(builtinContainers)("warns when $name holds two visible children", async ({ wrap }) => {
        const stderr = observeStderr();

        await render(
            wrap(
                <>
                    <GtkLabel>First</GtkLabel>
                    <GtkLabel>Second</GtkLabel>
                </>,
            ),
        );

        expect(stderr).toHaveBeenCalled();
    });

    it("warns about two visible children in a content or property slot, but not about hidden ones", async () => {
        const stderr = observeStderr();

        await render(
            <AdwToolbarView>
                <GtkSearchEntry visible={false} />
                <GtkLabel>Content</GtkLabel>
            </AdwToolbarView>,
        );

        expect(stderr).not.toHaveBeenCalled();

        await render(
            <AdwToolbarView>
                <GtkSearchEntry />
                <GtkLabel>Content</GtkLabel>
            </AdwToolbarView>,
        );

        expect(stderr).toHaveBeenCalledTimes(1);

        await render(
            <AdwHeaderBar
                titleWidget={
                    <>
                        <GtkLabel>Title</GtkLabel>
                        <GtkLabel>Subtitle</GtkLabel>
                    </>
                }
            />,
        );

        expect(stderr).toHaveBeenCalledTimes(2);
    });

    it("warns about a visible child before a hidden one in a child or property slot", async () => {
        const stderr = observeStderr();

        await render(
            <GtkScrolledWindow>
                <GtkLabel>Answer</GtkLabel>
                <GtkListBox visible={false} />
            </GtkScrolledWindow>,
        );

        expect(stderr).toHaveBeenCalledTimes(1);

        await render(
            <AdwHeaderBar
                titleWidget={
                    <>
                        <GtkLabel>Title</GtkLabel>
                        <GtkLabel visible={false}>Subtitle</GtkLabel>
                    </>
                }
            />,
        );

        expect(stderr).toHaveBeenCalledTimes(2);
    });

    it.each([
        {
            name: "a child",
            wrap: (children: ReactNode) => <GtkScrolledWindow>{children}</GtkScrolledWindow>,
        },
        {
            name: "a child of a property slot",
            wrap: (children: ReactNode) => <AdwHeaderBar titleWidget={<>{children}</>} />,
        },
        ...pageContainers,
    ])("warns when an update shows $name before a hidden one", async ({ wrap }) => {
        const view = (isLoading: boolean) =>
            wrap(
                <>
                    <GtkLabel visible={isLoading}>Loading</GtkLabel>
                    <GtkLabel visible={!isLoading}>Content</GtkLabel>
                </>,
            );

        const { rerender } = await render(view(false));
        const stderr = observeStderr();
        await rerender(view(true));
        expect(stderr).toHaveBeenCalledTimes(1);
        await rerender(view(false));
        expect(stderr).toHaveBeenCalledTimes(1);
    });

    it.each(pageContainers)("replaces, removes and adds the child of $name", async ({ wrap }) => {
        const ref = createRef<Gtk.Label>();
        const view = (name: string | null) => wrap(name !== null && <GtkLabel key={name} ref={ref} label={name} />);
        const { rerender } = await render(view("First"));
        const first = ref.current;
        await rerender(view("Second"));
        expect(first?.getRoot()).toBeNull();
        expect(ref.current?.getLabel()).toBe("Second");
        expect(ref.current?.getRoot()).not.toBeNull();
        await rerender(view(null));
        await rerender(view("Third"));
        expect(ref.current?.getRoot()).not.toBeNull();
    });

    it.each(pageContainers)("shows the last of two children of $name and warns", async ({ wrap }) => {
        const first = createRef<Gtk.Label>();
        const second = createRef<Gtk.Label>();
        const stderr = observeStderr();

        await render(
            wrap(
                <>
                    <GtkLabel ref={first}>First</GtkLabel>
                    <GtkLabel ref={second}>Second</GtkLabel>
                </>,
            ),
        );

        expect(first.current?.getParent()).toBeNull();
        expect(second.current?.getParent()).not.toBeNull();
        expect(stderr).toHaveBeenCalledTimes(1);
    });

    it.each(pageContainers)("warns when an update gives $name a child it drops", async ({ wrap }) => {
        const last = createRef<Gtk.Label>();

        const view = (hasFirst: boolean, isFirstVisible: boolean) =>
            wrap(
                <>
                    {hasFirst && <GtkLabel visible={isFirstVisible}>First</GtkLabel>}
                    <GtkLabel ref={last}>Last</GtkLabel>
                </>,
            );

        const { rerender } = await render(view(false, true));
        const stderr = observeStderr();
        await rerender(view(true, false));
        await rerender(view(false, true));
        expect(stderr).not.toHaveBeenCalled();
        await rerender(view(true, true));
        expect(stderr).toHaveBeenCalledTimes(1);
        expect(last.current?.getParent()).not.toBeNull();
    });

    it.each(pageContainers)("shows the Suspense fallback of $name, then its content again", async ({ wrap }) => {
        const content = createRef<Gtk.Label>();
        const fallback = createRef<Gtk.Label>();
        const { promise, resolve } = Promise.withResolvers<void>();

        const Content = ({ isLoading }: { isLoading: boolean }) => {
            if (isLoading) {
                use(promise);
            }

            return <GtkLabel ref={content}>Content</GtkLabel>;
        };

        const view = (isLoading: boolean) =>
            wrap(
                <Suspense fallback={<GtkLabel ref={fallback}>Loading</GtkLabel>}>
                    <Content isLoading={isLoading} />
                </Suspense>,
            );

        const { rerender } = await render(view(false));
        const label = content.current;
        const stderr = observeStderr();
        await rerender(view(true));
        expect(fallback.current?.getParent()).not.toBeNull();
        resolve();
        await waitFor(() => expect(fallback.current).toBeNull());
        expect(content.current).toBe(label);
        expect(label?.getParent()).not.toBeNull();
        expect(label?.getVisible()).toBe(true);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("reports the slots that show a hidden child when warning about a single-child slot", async () => {
        const stderr = observeStderr();

        await render(
            <AdwNavigationSplitView>
                <AdwNavigationPage title="Feeds">
                    <GtkLabel>Feeds</GtkLabel>
                </AdwNavigationPage>
                <AdwNavigationPage title="Articles">
                    <GtkLabel>Articles</GtkLabel>
                </AdwNavigationPage>
            </AdwNavigationSplitView>,
        );

        expect(stderr).toHaveBeenCalledTimes(1);
        const warning = String(stderr.mock.calls[0]?.[0]);
        expect(warning).not.toContain("<GtkBox>");

        await render(
            <AdwToolbarView>
                <GtkSearchEntry />
                <GtkLabel>Content</GtkLabel>
            </AdwToolbarView>,
        );

        const toolbarWarning = String(stderr.mock.calls[1]?.[0]);
        expect(toolbarWarning).toContain("<GtkBox>");
        expect(toolbarWarning).toContain("top={<GtkSearchEntry />}");
    });

    it("leaves out props that only refer to a widget when warning about a window's hidden child", async () => {
        const stderr = observeStderr();

        await render(
            <GtkWindow title="Advice">
                <GtkLabel>First</GtkLabel>
                <GtkLabel>Second</GtkLabel>
            </GtkWindow>,
        );

        expect(stderr).toHaveBeenCalledTimes(1);
        const warning = String(stderr.mock.calls[0]?.[0]);
        expect(warning).toContain("titlebar={<GtkLabel />}");
        expect(warning).not.toContain("focusWidget");
        expect(warning).not.toContain("defaultWidget");
    });

    it("leaves out props libadwaita does not support when warning about an Adwaita window's hidden child", async () => {
        const stderr = observeStderr();

        await render(
            <AdwWindow title="Advice">
                <GtkLabel>First</GtkLabel>
                <GtkLabel>Second</GtkLabel>
            </AdwWindow>,
        );

        expect(stderr).toHaveBeenCalledTimes(1);
        const warning = String(stderr.mock.calls[0]?.[0]);
        expect(warning).not.toContain("titlebar");
        expect(warning).not.toContain("child={");
    });

    it("accepts a scrollable widget and replaces it without retaining the old child", async () => {
        const ref = createRef<Adw.ClampScrollable>();

        const view = (key: string) => (
            <AdwClampScrollable ref={ref}>
                <GtkTextView key={key} />
            </AdwClampScrollable>
        );

        const { rerender } = await render(view("first"));
        const first = ref.current?.getChild();
        expect(first).toBeInstanceOf(Gtk.TextView);
        await rerender(view("second"));
        expect(ref.current?.getChild()).not.toBe(first);
        expect(first?.getParent()).toBeNull();
    });

    it.each([
        { name: "a widget", child: () => new Gtk.TextView() },
        { name: "an element", child: () => <GtkTextView /> },
    ])("accepts a scrollable widget given as $name in its child prop", async ({ child }) => {
        const ref = createRef<Adw.ClampScrollable>();

        const criticals = await collectCriticals(async () => {
            await render(<AdwClampScrollable ref={ref} {...untyped({ child: child() })} />);
        });

        expect(criticals).toEqual([]);
        expect(ref.current?.getChild()).toBeInstanceOf(Gtk.TextView);
    });

    it.each([
        { name: "a widget", child: () => new Gtk.Label({ label: "Not scrollable" }) },
        { name: "an element", child: () => <GtkLabel label="Not scrollable" /> },
    ])("refuses a widget that is not scrollable given as $name in its child prop", async ({ child }) => {
        await expect(render(<AdwClampScrollable {...untyped({ child: child() })} />)).rejects.toThrow();
    });

    it.each([
        { name: "AdwWrapBox", wrap: (children: ReactNode) => <AdwWrapBox>{children}</AdwWrapBox> },
        { name: "GtkBox", wrap: (children: ReactNode) => <GtkBox>{children}</GtkBox> },
        { name: "GtkListBox", wrap: (children: ReactNode) => <GtkListBox>{children}</GtkListBox> },
        { name: "GtkFlowBox", wrap: (children: ReactNode) => <GtkFlowBox>{children}</GtkFlowBox> },
    ])("orders, inserts and removes $name children", async ({ wrap: container }) => {
        const wrap = (names: string[]) => container(names.map((name) => <GtkLabel key={name}>{name}</GtkLabel>));
        const { rerender } = await render(wrap(["A", "B"]));
        const first = screen.getByText("A");
        await rerender(wrap(["B", "C", "A"]));
        expect(screen.getByText("B")).toAppearBefore(screen.getByText("C"));
        expect(screen.getByText("C")).toAppearBefore(first);
        await rerender(wrap(["C"]));
        expect(screen.queryByText("A")).toBeNull();
        expect(screen.queryByText("B")).toBeNull();
    });

    it.each([
        { name: "GtkBox", wrap: (children: ReactNode) => <GtkBox>{children}</GtkBox> },
        { name: "GtkListBox", wrap: (children: ReactNode) => <GtkListBox>{children}</GtkListBox> },
        { name: "GtkFlowBox", wrap: (children: ReactNode) => <GtkFlowBox>{children}</GtkFlowBox> },
    ])("keeps keyboard focus in a moved $name child", async ({ wrap: container }) => {
        const wrap = (names: string[]) => container(names.map((name) => <GtkButton key={name} label={name} />));
        const { rerender } = await render(wrap(["A", "B", "C"]));
        const moved = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "A" });
        moved.grabFocus();
        await rerender(wrap(["B", "C", "A"]));
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "C" })).toAppearBefore(moved);
        expect(moved).toHaveFocus();
    });

    it.each([
        { name: "GtkListBox", wrap: (children: ReactNode) => <GtkListBox>{children}</GtkListBox> },
        { name: "GtkFlowBox", wrap: (children: ReactNode) => <GtkFlowBox>{children}</GtkFlowBox> },
    ])("keeps the typed text of a moved $name child unselected", async ({ wrap: container }) => {
        const wrap = (names: string[]) =>
            container(names.map((name) => <GtkSearchEntry key={name} accessibleLabel={name} />));

        const { rerender } = await render(wrap(["A", "B"]));
        const moved = screen.getByRole(Gtk.AccessibleRole.SEARCH_BOX, { name: "A" });
        await userEvent.type(moved, "Ada");
        await rerender(wrap(["B", "A"]));
        expect(moved).toHaveFocus();
        expect(moved).not.toHaveSelection();
    });
});

describe("default slots and non-widget children", () => {
    it("renders and updates children in native list items and section headers", async () => {
        const strings = ["one", "two"];

        const list = (prefix: string) => (
            <GtkListView
                model={<GtkNoSelection model={<GtkStringList strings={strings} />} />}
                factory={
                    <ItemFactory
                        renderItem={(item) => (
                            <GtkLabel>
                                {item instanceof Gtk.StringObject ? `${prefix} ${item.getString()}` : "Invalid item"}
                            </GtkLabel>
                        )}
                    />
                }
                headerFactory={<ItemFactory renderItem={() => <GtkLabel>{prefix} header</GtkLabel>} />}
            />
        );

        const { rerender, unmount } = await render(list("Initial"));
        expect(await screen.findByText("Initial one")).toBeVisible();
        expect(await screen.findByText("Initial header")).toBeVisible();
        await rerender(list("Updated"));
        expect(await screen.findByText("Updated two")).toBeVisible();
        expect(await screen.findByText("Updated header")).toBeVisible();
        expect(screen.queryByText("Initial one")).toBeNull();
        await unmount();
        expect(screen.queryByText("Updated header")).toBeNull();
    });

    it("updates and removes action-bar and entry-row slots", async () => {
        const contents = (show: boolean) => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkActionBar start={show && <GtkLabel>Start</GtkLabel>} end={<GtkLabel>End</GtkLabel>} />
                <AdwEntryRow
                    title="Entry"
                    prefix={show && <GtkLabel>Prefix</GtkLabel>}
                    suffix={<GtkLabel>Suffix</GtkLabel>}
                />
            </GtkBox>
        );

        const { rerender } = await render(contents(true));
        expect(screen.getByText("Start")).toBeVisible();
        expect(screen.getByText("Prefix")).toBeVisible();
        await rerender(contents(false));
        expect(screen.queryByText("Start")).toBeNull();
        expect(screen.queryByText("Prefix")).toBeNull();
        expect(screen.getByText("End")).toBeVisible();
        expect(screen.getByText("Suffix")).toBeVisible();
    });

    it("updates the accepted native types of a drop controller", async () => {
        const ref = createRef<Gtk.DropTarget>();

        const target = (types: GtkDropTargetProps["types"]) => (
            <GtkLabel controllers={<GtkDropTarget ref={ref} types={types} />}>Drop here</GtkLabel>
        );

        const { rerender, unmount } = await render(target([GObject.TYPE_STRING]));
        const controller = ref.current;
        expect(controller?.getGtypes()).toEqual([GObject.TYPE_STRING]);
        expect(controller?.getWidget()).toBe(screen.getByText("Drop here"));
        await rerender(target([GObject.TYPE_INT]));
        expect(controller?.getGtypes()).toEqual([GObject.TYPE_INT]);
        await rerender(target([Gdk.FileList]));
        expect(controller?.getGtypes()).toEqual([typeFromName("GdkFileList")]);
        await unmount();
        expect(controller?.getWidget()).toBeNull();
    });

    it("moves an action group to its new prefix and removes it from the prefix it holds", async () => {
        const box = createRef<Gtk.Box>();

        const toolbar = (prefix: string | null) => (
            <GtkBox
                ref={box}
                actionGroups={
                    prefix === null ? null : (
                        <GSimpleActionGroup prefix={prefix} actions={<GSimpleAction name="go" />} />
                    )
                }
            />
        );

        const reachable = () => ({
            tab: box.current?.activateAction("tab.go", null),
            editor: box.current?.activateAction("editor.go", null),
        });

        const { rerender } = await render(toolbar("tab"));
        expect(reachable()).toEqual({ tab: true, editor: false });
        await rerender(toolbar("editor"));
        expect(reachable()).toEqual({ tab: false, editor: true });
        await rerender(toolbar(null));
        expect(reachable()).toEqual({ tab: false, editor: false });
    });

    it("keeps column objects ordered and sorted through insertion, moves and removal", async () => {
        const ref = createRef<Gtk.ColumnView>();

        const columns = (titles: string[]) => (
            <GtkColumnView ref={ref}>
                {titles.map((title) => (
                    <GtkColumnViewColumn key={title} title={title} sorter={<GtkCustomSorter />} />
                ))}
            </GtkColumnView>
        );

        const { rerender } = await render(columns(["A", "B"]));
        const model = ref.current?.getColumns();
        const first = model?.getItem(0);
        const sorter = ref.current?.getSorter();
        ref.current?.sortByColumn(model?.getItem(1) as Gtk.ColumnViewColumn, Gtk.SortType.DESCENDING);
        await rerender(columns(["B", "C", "A"]));
        expect(model?.getNItems()).toBe(3);
        expect(model?.getItem(2)).toBe(first);
        expect(sorter).toHaveObjectProperty("primary-sort-column", model?.getItem(0));
        expect(sorter).toHaveObjectProperty("primary-sort-order", Gtk.SortType.DESCENDING);
        await rerender(columns(["C"]));
        expect(model?.getNItems()).toBe(1);
        expect(model?.getItem(0)).toHaveObjectProperty("title", "C");
    });

    it("adds preferences pages and detaches removed pages", async () => {
        const ref = createRef<Adw.PreferencesDialog>();

        const dialog = (title: string) => (
            <AdwPreferencesDialog ref={ref}>
                <AdwPreferencesPage key={title} title={title}>
                    <AdwPreferencesGroup>
                        <GtkLabel>{title} settings</GtkLabel>
                    </AdwPreferencesGroup>
                </AdwPreferencesPage>
            </AdwPreferencesDialog>
        );

        const { rerender } = await render(dialog("First"));
        expect(await screen.findByText("First settings")).toBeVisible();
        await rerender(dialog("Second"));
        expect(await screen.findByText("Second settings")).toBeVisible();
        expect(screen.queryByText("First settings")).toBeNull();
    });

    it("adds pages to a preferences window and removes them", async () => {
        const windowRef = createRef<Adw.PreferencesWindow>();
        const generalRef = createRef<Adw.PreferencesPage>();
        const privacyRef = createRef<Adw.PreferencesPage>();
        const stderr = observeStderr();

        const preferences = (hasGeneral: boolean) => (
            <AdwPreferencesWindow ref={windowRef} title="Preferences">
                {hasGeneral && <AdwPreferencesPage ref={generalRef} title="General" />}
                <AdwPreferencesPage ref={privacyRef} title="Privacy" />
            </AdwPreferencesWindow>
        );

        const { rerender } = await render(preferences(true));
        const window = windowRef.current;
        const general = generalRef.current;
        expect(window?.getVisiblePage()).toBe(general);
        expect(window).toContainElement(privacyRef.current);
        await rerender(preferences(false));
        expect(window).not.toContainElement(general);
        expect(window).toContainElement(privacyRef.current);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("renders shortcut sections and their items through the dialog", async () => {
        await render(
            <AdwShortcutsDialog>
                <AdwShortcutsSection title="Editing">
                    <AdwShortcutsItem title="Copy selection" accelerator="<Control>c" />
                </AdwShortcutsSection>
            </AdwShortcutsDialog>,
        );

        expect(await screen.findByText("Copy selection")).toBeVisible();
        expect(screen.getByText("Editing")).toBeVisible();
    });

    it("adds the sections given to a shortcuts window", async () => {
        const window = createRef<Gtk.ShortcutsWindow>();

        await render(
            <GtkShortcutsWindow ref={window}>
                <GtkShortcutsSection sectionName="editing" title="Editing">
                    <GtkShortcutsGroup title="Clipboard">
                        <GtkShortcutsShortcut accelerator="<Control>c" title="Copy selection" />
                    </GtkShortcutsGroup>
                </GtkShortcutsSection>
            </GtkShortcutsWindow>,
        );

        expect(window.current?.sectionName).toBe("editing");
    });

    it("shows the section a shortcuts window names", async () => {
        const window = createRef<Gtk.ShortcutsWindow>();

        await render(
            <GtkShortcutsWindow ref={window} sectionName="editing">
                <GtkShortcutsSection sectionName="editing" title="Editing" />
                <GtkShortcutsSection sectionName="help" title="Help" />
            </GtkShortcutsWindow>,
        );

        expect(window.current?.sectionName).toBe("editing");
    });

    it("places the groups of a shortcuts section in its pages", async () => {
        const section = createRef<Gtk.ShortcutsSection>();
        const group = createRef<Gtk.ShortcutsGroup>();

        await render(
            <GtkShortcutsWindow>
                <GtkShortcutsSection ref={section} sectionName="editing" title="Editing">
                    <GtkShortcutsGroup ref={group} title="Clipboard" />
                </GtkShortcutsSection>
            </GtkShortcutsWindow>,
        );

        expect(group.current?.getAncestor(Gtk.Stack)?.getAncestor(Gtk.ShortcutsSection)).toBe(section.current);
    });

    it("shows the title of a shortcuts group before its shortcuts", async () => {
        const group = createRef<Gtk.ShortcutsGroup>();

        await render(
            <GtkShortcutsWindow>
                <GtkShortcutsSection sectionName="editing" title="Editing">
                    <GtkShortcutsGroup ref={group} title="Clipboard">
                        <GtkShortcutsShortcut accelerator="<Control>c" title="Copy selection" />
                    </GtkShortcutsGroup>
                </GtkShortcutsSection>
            </GtkShortcutsWindow>,
        );

        const first = group.current?.getFirstChild();
        expect(first instanceof Gtk.Label ? first.getLabel() : null).toBe("Clipboard");
    });

    it.each(shortcutsLevels)("refuses removing a child of $name", async ({ wrap, child }) => {
        const view = (hasSecond: boolean) => wrap([child("first"), hasSecond && child("second")]);
        const { rerender } = await render(view(true));
        await expect(rerender(view(false))).rejects.toThrow();
    });

    it.each(shortcutsLevels)("refuses adding a child before another in $name", async ({ wrap, child }) => {
        const view = (hasFirst: boolean) => wrap([hasFirst && child("first"), child("second")]);
        const { rerender } = await render(view(false));
        await expect(rerender(view(true))).rejects.toThrow();
    });

    it.each(shortcutsLevels)("refuses moving a child of $name", async ({ wrap, child }) => {
        const { rerender } = await render(wrap([child("first"), child("second")]));
        await expect(rerender(wrap([child("second"), child("first")]))).rejects.toThrow();
    });
});

describe("relations GTK sets through a method", () => {
    it("gives a key controller the input method placed in it, with the controller's widget as its client", async () => {
        const controller = createRef<Gtk.EventControllerKey>();
        const inputMethod = createRef<Gtk.IMMulticontext>();
        const preeditChanges = vi.fn();
        const settings = Gtk.Settings.getDefault();
        const imModule = settings?.gtkImModule ?? null;

        onTestFinished(() => {
            if (settings) {
                settings.gtkImModule = imModule;
            }
        });

        const field = (input: "none" | "keys" | "input method") => (
            <GtkDrawingArea
                focusable
                contentWidth={40}
                contentHeight={20}
                controllers={
                    input !== "none" && (
                        <GtkEventControllerKey ref={controller}>
                            {input === "input method" && (
                                <GtkIMMulticontext ref={inputMethod} onPreeditChanged={preeditChanges} />
                            )}
                        </GtkEventControllerKey>
                    )
                }
            />
        );

        const { rerender } = await render(field("none"));
        await rerender(field("input method"));
        expect(controller.current?.getImContext()).toBe(inputMethod.current);

        await act(() => {
            if (settings) {
                settings.gtkImModule = "gtk-im-context-simple";
            }
        });

        expect(preeditChanges).toHaveBeenCalled();
        await rerender(field("keys"));
        expect(controller.current?.getImContext()).toBeNull();
    });

    it("gives an input method its client widget before a new window maps the widget", async () => {
        const events: string[] = [];

        class RecordedInputMethodBase extends Gtk.IMContext {
            override vfuncSetClientWidget(widget: Gtk.Widget | null): void {
                events.push(widget === null ? "no client widget" : "client widget");
            }
        }

        const RecordedInputMethod = createElementComponent(
            "GtkxRecordedInputMethod",
            registerClass(RecordedInputMethodBase, { typeName: "GtkxRecordedInputMethod" }),
        );

        const { unmount } = await render(
            <GtkWindow>
                <GtkDrawingArea
                    focusable
                    onMap={() => events.push("map")}
                    controllers={
                        <GtkEventControllerKey>
                            <RecordedInputMethod />
                        </GtkEventControllerKey>
                    }
                />
            </GtkWindow>,
            { container: rootElement },
        );

        expect(events).toEqual(["client widget", "map"]);
        await unmount();
        expect(events.at(-1)).toBe("no client widget");
    });

    it("drives the entry a search bar names, and stops once the prop is removed", async () => {
        const bar = createRef<Gtk.SearchBar>();
        const entry = createRef<Gtk.SearchEntry>();

        const Search = ({ isConnected }: { isConnected: boolean }) => {
            const [shown, setShown] = useState<Gtk.SearchEntry | null>(null);

            return (
                <GtkSearchBar ref={bar} entry={isConnected ? shown : undefined}>
                    <GtkBox>
                        <GtkSearchEntry
                            ref={(instance) => {
                                entry.current = instance;
                                setShown(instance);
                            }}
                        />
                    </GtkBox>
                </GtkSearchBar>
            );
        };

        const stopSearch = async (): Promise<boolean | undefined> => {
            await act(() => {
                bar.current?.setSearchMode(true);
                entry.current?.emit("stop-search");
            });

            return bar.current?.getSearchMode();
        };

        const { rerender } = await render(<Search isConnected />);
        expect(await stopSearch()).toBe(false);
        await rerender(<Search isConnected={false} />);
        expect(await stopSearch()).toBe(true);
    });

    it("selects the tab page rendered selected and reports the pages the view selects", async () => {
        const view = createRef<Adw.TabView>();
        const selectedTitle = () => view.current?.getSelectedPage()?.getTitle();
        let select: (path: string | undefined) => void = () => undefined;

        const Documents = ({ paths }: { paths: string[] }) => {
            const [active, setActive] = useState<string | undefined>(paths.at(-1));
            select = setActive;

            return (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkLabel label={`Active: ${active ?? "none"}`} />
                    <AdwTabView ref={view} vexpand>
                        {paths.map((path) => (
                            <AdwTabPage
                                key={path}
                                title={path}
                                selected={active === undefined ? undefined : path === active}
                                onNotifySelected={(selected) => {
                                    if (selected) {
                                        setActive(path);
                                    }
                                }}
                            >
                                <GtkLabel label={path} />
                            </AdwTabPage>
                        ))}
                    </AdwTabView>
                </GtkBox>
            );
        };

        const { rerender } = await render(<Documents paths={["a.ts", "b.ts"]} />);
        expect(selectedTitle()).toBe("b.ts");

        await act(() => {
            select("a.ts");
        });

        expect(selectedTitle()).toBe("a.ts");
        await rerender(<Documents paths={["a.ts", "b.ts", "c.ts"]} />);
        expect(selectedTitle()).toBe("a.ts");

        await act(() => {
            const page = view.current?.getNthPage(2);

            if (page) {
                view.current?.setSelectedPage(page);
            }
        });

        expect(screen.getByText("Active: c.ts")).toBeVisible();

        await act(() => {
            select(undefined);
        });

        expect(selectedTitle()).toBe("c.ts");
    });

    it("plays a media file element and builds a new one for a file with another URI", async () => {
        const video = createRef<Gtk.Video>();
        const fixture = fileURLToPath(new URL("../fixtures/silent.webm", import.meta.url));
        const directory = mkdtempSync(join(tmpdir(), "gtkx-media-file-"));

        onTestFinished(() => {
            rmSync(directory, { recursive: true });
        });

        const copy = join(directory, "copy.webm");
        copyFileSync(fixture, copy);

        const preview = (path: string, playing: boolean) => (
            <GtkVideo
                ref={video}
                vexpand
                mediaStream={<GtkMediaFile muted playing={playing} file={Gio.File.newForPath(path)} />}
            />
        );

        const { rerender } = await render(preview(fixture, true));
        const first = video.current?.getMediaStream();
        expect(first).toBeInstanceOf(Gtk.MediaFile);
        expect(first instanceof Gtk.MediaFile && first.getFile()?.getPath()).toBe(fixture);
        expect(first?.getMuted()).toBe(true);
        expect(first?.getPlaying()).toBe(true);
        await rerender(preview(fixture, false));
        expect(video.current?.getMediaStream()).toBe(first);
        expect(first?.getPlaying()).toBe(false);
        await rerender(preview(copy, true));
        const second = video.current?.getMediaStream();
        expect(second instanceof Gtk.MediaFile && second.getFile()?.getPath()).toBe(copy);
        expect(second?.getMuted()).toBe(true);
        expect(second?.getPlaying()).toBe(true);
        expect(first instanceof Gtk.MediaFile && first.getFile()).toBeNull();
    });

    it("stops a media file whose element React removes or replaces, without telling the app", async () => {
        const video = createRef<Gtk.Video>();
        const fixture = fileURLToPath(new URL("../fixtures/silent.webm", import.meta.url));
        const onNotifyPlaying = vi.fn();

        const Player = ({ clip }: { clip: string | null }) => (
            <GtkBox>
                {clip !== null && (
                    <GtkVideo
                        ref={video}
                        mediaStream={
                            <GtkMediaFile
                                key={clip}
                                muted
                                loop
                                playing
                                file={Gio.File.newForPath(fixture)}
                                onNotifyPlaying={onNotifyPlaying}
                            />
                        }
                    />
                )}
            </GtkBox>
        );

        const { rerender } = await render(<Player clip="first" />);
        const first = video.current?.getMediaStream();
        expect(first?.getPlaying()).toBe(true);
        await rerender(<Player clip="second" />);
        const second = video.current?.getMediaStream();
        expect(first?.getPlaying()).toBe(false);
        expect(second?.getPlaying()).toBe(true);
        await rerender(<Player clip={null} />);
        expect(second?.getPlaying()).toBe(false);
        expect(onNotifyPlaying).not.toHaveBeenCalled();
    });
});
