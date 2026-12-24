import type { FragmentInstance, ReactNode, Ref, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBottomSheet,
    AdwCarousel,
    AdwNavigationSplitView,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwSwitchRow,
    AdwTabPage,
    AdwTabView,
    AdwWrapBox,
} from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkEntry,
    GtkFixed,
    GtkFlowBox,
    GtkFrame,
    GtkGLArea,
    GtkGrid,
    GtkGridLayout,
    GtkGridLayoutChild,
    GtkLabel,
    GtkListBox,
    GtkNotebook,
    GtkOverlay,
    GtkPaned,
    GtkPopover,
    GtkScrolledWindow,
    GtkStack,
    GtkStackPage,
    GtkTextBuffer,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { GtkSourceCompletion, GtkSourceView } from "@gtkx/jsx/gtksource";
import { rootElement } from "@gtkx/react";
import { getWidgetText, render, screen, waitFor, within } from "@gtkx/testing";
import { renderChildren } from "@gtkx/testing/internal";
import { Activity, type ActivityProps, Component, createRef, Fragment, useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { createApplicationRenderer } from "../helpers/application-render.js";
import { getBufferText, getTextBuffer } from "../helpers/buffer-text.js";
import { buildPlainNotebook } from "../helpers/notebook-render.js";

type ReorderCase<Container> = {
    build: (ref: RefObject<Container | null>) => (items: string[]) => ReactNode;
    read: (container: Container) => string[];
};

const TEXT_SEGMENTS = ["First", "Second", "Third"];
const renderApplication = createApplicationRenderer("org.gtkx.hostconfigtest");
const CAROUSEL_CASE: ReorderCase<Adw.Carousel> = { build: buildCarousel, read: carouselLabels };
const NOTEBOOK_CASE: ReorderCase<Gtk.Notebook> = { build: buildPlainNotebook, read: tabLabels };
const TAB_VIEW_CASE: ReorderCase<Adw.TabView> = { build: buildTabView, read: tabViewTitles };

const getLabelTexts = (boxRef: RefObject<Gtk.Box | null>): string[] => {
    const box = boxRef.current;

    if (box === null) {
        throw new Error("expected the box ref to be assigned");
    }

    return within(box)
        .getAllByRole(Gtk.AccessibleRole.LABEL, { as: Gtk.Label })
        .map((widget) => widget.getLabel());
};

const titledWindows = (titles: string[]): ReactNode =>
    titles.map((title) => <GtkApplicationWindow key={title} title={title} />);

const verticalBox = (children: ReactNode): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>{children}</GtkBox>
);

const renderVerticalBox = (children: ReactNode) => render(verticalBox(children));
const renderLabelBox = (text: string) => renderVerticalBox(<GtkLabel>{text}</GtkLabel>);

const expectRenderToThrow = async (element: ReactNode): Promise<void> => {
    await expect(render(element)).rejects.toThrow();
};

const buildLabelBox = (boxRef: RefObject<Gtk.Box | null>) => (items: string[]) => (
    <GtkBox ref={boxRef} orientation={Gtk.Orientation.VERTICAL}>
        {items.map((item) => (
            <GtkLabel key={item}>{item}</GtkLabel>
        ))}
    </GtkBox>
);

const renderOrderedLabelBox = async () => {
    const boxRef = createRef<Gtk.Box>();
    const { rerender } = await renderChildren(["A", "B", "C"], buildLabelBox(boxRef));
    expect(getLabelTexts(boxRef)).toEqual(["A", "B", "C"]);

    return { boxRef, rerender };
};

function RemovableChildBox({ shouldShowChild }: { shouldShowChild: boolean }) {
    return verticalBox(shouldShowChild && <GtkLabel>Removable</GtkLabel>);
}

function RemovableChildFrame({ shouldShowChild }: { shouldShowChild: boolean }) {
    return <GtkFrame>{shouldShowChild && <GtkLabel>Child</GtkLabel>}</GtkFrame>;
}

type SheetPageProps = {
    hasDelete?: boolean;
    hasAdd?: boolean;
    isVisible?: boolean;
    mode?: ActivityProps["mode"];
};

/** A page with a closed bottom sheet, which takes the focus while it is hidden. */
function SheetPage({ hasDelete = true, hasAdd = false, isVisible = true, mode = "visible" }: SheetPageProps) {
    return (
        <AdwBottomSheet sheet={<GtkLabel>Sheet</GtkLabel>}>
            <GtkBox>
                <Activity mode={mode}>{hasDelete && <GtkButton label="Delete" visible={isVisible} />}</Activity>
                {hasAdd && <GtkButton label="Add" />}
            </GtkBox>
        </AdwBottomSheet>
    );
}

const grabbedRoot = (name: string): Gtk.Root => {
    const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name });
    const root = button.getRoot();

    if (root === null) {
        throw new Error("expected the button to be in a window");
    }

    button.grabFocus();
    expect(button).toHaveFocus();

    return root;
};

function TextBox({ text }: { text: string }) {
    return verticalBox(<GtkLabel>{text}</GtkLabel>);
}

function OptionalTextBox({ shouldShowText }: { shouldShowText: boolean }) {
    return verticalBox(<GtkLabel>{shouldShowText && "Removable Text"}</GtkLabel>);
}

function StackPageText({ text }: { text: string | null }) {
    return (
        <GtkStack>
            <GtkStackPage name="page">{text}</GtkStackPage>
        </GtkStack>
    );
}

function carouselLabels(carousel: Adw.Carousel): string[] {
    const labels: string[] = [];

    for (let index = 0; index < carousel.getNPages(); index += 1) {
        const page = carousel.getNthPage(index);

        if (page instanceof Gtk.Label) {
            labels.push(page.getText());
        }
    }

    return labels;
}

function buildCarousel(ref: RefObject<Adw.Carousel | null>) {
    return (items: string[]) => (
        <AdwCarousel ref={ref}>
            {items.map((text) => (
                <GtkLabel key={text}>{text}</GtkLabel>
            ))}
        </AdwCarousel>
    );
}

function tabLabels(notebook: Gtk.Notebook): string[] {
    return within(notebook)
        .getAllByRole(Gtk.AccessibleRole.TAB)
        .map((tab) => getWidgetText(within(tab).getByRole(Gtk.AccessibleRole.LABEL)) ?? "");
}

function tabViewTitles(view: Adw.TabView): string[] {
    const titles: string[] = [];

    for (let index = 0; index < view.getNPages(); index += 1) {
        titles.push(view.getNthPage(index).getTitle());
    }

    return titles;
}

function buildTabView(ref: RefObject<Adw.TabView | null>) {
    return (items: string[]) => (
        <AdwTabView ref={ref}>
            {items.map((title) => (
                <AdwTabPage key={title} title={title}>
                    <GtkLabel>{title}</GtkLabel>
                </AdwTabPage>
            ))}
        </AdwTabView>
    );
}

async function reorderAndRead<Container>(
    { build, read }: ReorderCase<Container>,
    initial: string[],
    next: string[],
): Promise<string[]> {
    const ref = createRef<Container>();
    const { rerender } = await renderChildren(initial, build(ref));
    await rerender(next);

    return read(ref.current as Container);
}

function* walk(widget: Gtk.Widget): IterableIterator<Gtk.Widget> {
    let child = widget.getFirstChild();

    while (child) {
        yield child;
        yield* walk(child);
        child = child.getNextSibling();
    }
}

const getRows = (ref: RefObject<Adw.PreferencesGroup | null>): Adw.PreferencesRow[] => {
    const group = ref.current;

    if (group === null) {
        throw new Error("expected the preferences group ref to be assigned");
    }

    return [...walk(group)].filter((widget) => widget instanceof Adw.PreferencesRow);
};

const getRowTitles = (ref: RefObject<Adw.PreferencesGroup | null>): string[] =>
    getRows(ref).map((row) => row.getTitle());

const countParentNotifications = (widget: Gtk.Widget): (() => number) => {
    let notifications = 0;

    widget.connect("notify::parent", () => {
        notifications += 1;
    });

    return () => notifications;
};

const buildGroup = (ref: RefObject<Adw.PreferencesGroup | null>) => (items: string[]) => (
    <AdwPreferencesGroup ref={ref}>
        {items.map((title) => (
            <AdwSwitchRow key={title} title={title} />
        ))}
    </AdwPreferencesGroup>
);

const expectRebuiltTitles = async (initial: string[], rebuilt: string[]): Promise<void> => {
    const ref = createRef<Adw.PreferencesGroup>();
    const { rerender } = await renderChildren(initial, buildGroup(ref));
    await rerender(rebuilt);
    expect(getRowTitles(ref)).toEqual(rebuilt);
};

type Wrap = (children: ReactNode) => ReactNode;

const IN_PLACE_CONTAINERS: [string, Wrap][] = [
    ["GtkBox", (children) => <GtkBox>{children}</GtkBox>],
    ["AdwWrapBox", (children) => <AdwWrapBox>{children}</AdwWrapBox>],
    ["GtkOverlay", (children) => <GtkOverlay overlay={children} />],
    ["GtkFixed", (children) => <GtkFixed>{children}</GtkFixed>],
    ["GtkGrid", (children) => <GtkGrid>{children}</GtkGrid>],
];

const INSERTING_CONTAINERS: [string, Wrap][] = [
    ...IN_PLACE_CONTAINERS,
    ["AdwPreferencesPage", (children) => <AdwPreferencesPage>{children}</AdwPreferencesPage>],
];

const buildGroups = (wrap: Wrap, ref: Ref<Gtk.Box>) => (titles: string[]) => (
    <GtkBox ref={ref}>{wrap(titles.map((title) => <AdwPreferencesGroup key={title} title={title} />))}</GtkBox>
);

const getGroups = (container: Gtk.Widget): Adw.PreferencesGroup[] =>
    [...walk(container)].filter((widget) => widget instanceof Adw.PreferencesGroup);

const getGroupTitles = (container: Gtk.Widget): string[] => getGroups(container).map((group) => group.getTitle());

type OrderCheck = (initial: string[], next: string[]) => Promise<string[][]>;

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? <GtkLabel label="Recovered" /> : this.props.children;
    }
}

const LayoutEffect = ({ onLayout }: { onLayout: () => void }): ReactNode => {
    useLayoutEffect(onLayout);

    return null;
};

const notText: unknown = 42;
const untyped = (props: Record<string, unknown>): Record<string, unknown> => props;

const isPopover = (item: string): boolean => item.startsWith("p");

const withPopovers = (items: string[], child: (item: string) => ReactNode): ReactNode =>
    items.map((item) => (isPopover(item) ? <GtkPopover key={item} /> : child(item)));

const labelChild = (item: string): ReactNode => <GtkLabel key={item}>{item}</GtkLabel>;

const collectAt = <Item,>(at: (index: number) => Item | null): Item[] => {
    const items: Item[] = [];

    for (let item = at(0); item !== null; item = at(items.length)) {
        items.push(item);
    }

    return items;
};

const labelsAt = (at: (index: number) => Gtk.Widget | null): string[] =>
    collectAt(at).map((widget) => getWidgetText(widget) ?? "");

const directLabels = (widget: Gtk.Widget): string[] => {
    const labels: string[] = [];

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        if (child instanceof Gtk.Label) {
            labels.push(child.getLabel());
        }
    }

    return labels;
};

const checkOrder =
    <Container,>({ build, read }: ReorderCase<Container>): OrderCheck =>
    async (initial, next) => {
        const ref = createRef<Container>();
        const { rerender } = await renderChildren(initial, build(ref));
        const mounted = read(ref.current as Container);
        await rerender(next);

        return [mounted, read(ref.current as Container)];
    };

const POPOVER_CASES: [string, OrderCheck][] = [
    [
        "GtkBox",
        checkOrder<Gtk.Box>({
            build: (ref) => (items) => <GtkBox ref={ref}>{withPopovers(items, labelChild)}</GtkBox>,
            read: directLabels,
        }),
    ],
    [
        "AdwWrapBox",
        checkOrder<Adw.WrapBox>({
            build: (ref) => (items) => <AdwWrapBox ref={ref}>{withPopovers(items, labelChild)}</AdwWrapBox>,
            read: directLabels,
        }),
    ],
    [
        "GtkFixed",
        checkOrder<Gtk.Fixed>({
            build: (ref) => (items) => <GtkFixed ref={ref}>{withPopovers(items, labelChild)}</GtkFixed>,
            read: directLabels,
        }),
    ],
    [
        "GtkGrid",
        checkOrder<Gtk.Grid>({
            build: (ref) => (items) => <GtkGrid ref={ref}>{withPopovers(items, labelChild)}</GtkGrid>,
            read: directLabels,
        }),
    ],
    [
        "GtkListBox",
        checkOrder<Gtk.ListBox>({
            build: (ref) => (items) => <GtkListBox ref={ref}>{withPopovers(items, labelChild)}</GtkListBox>,
            read: (list) => labelsAt((index) => list.getRowAtIndex(index)?.getChild() ?? null),
        }),
    ],
    [
        "GtkFlowBox",
        checkOrder<Gtk.FlowBox>({
            build: (ref) => (items) => <GtkFlowBox ref={ref}>{withPopovers(items, labelChild)}</GtkFlowBox>,
            read: (flow) => labelsAt((index) => flow.getChildAtIndex(index)?.getChild() ?? null),
        }),
    ],
    [
        "AdwCarousel",
        checkOrder<Adw.Carousel>({
            build: (ref) => (items) => <AdwCarousel ref={ref}>{withPopovers(items, labelChild)}</AdwCarousel>,
            read: carouselLabels,
        }),
    ],
    [
        "GtkNotebook",
        checkOrder<Gtk.Notebook>({
            build: (ref) => (items) => <GtkNotebook ref={ref}>{withPopovers(items, labelChild)}</GtkNotebook>,
            read: (notebook) => labelsAt((index) => (index < notebook.getNPages() ? notebook.getNthPage(index) : null)),
        }),
    ],
    [
        "AdwTabView",
        checkOrder<Adw.TabView>({
            build: (ref) => (items) => (
                <AdwTabView ref={ref}>
                    {withPopovers(items, (item) => (
                        <AdwTabPage key={item} title={item}>
                            <GtkLabel>{item}</GtkLabel>
                        </AdwTabPage>
                    ))}
                </AdwTabView>
            ),
            read: tabViewTitles,
        }),
    ],
    [
        "AdwPreferencesPage",
        checkOrder<Adw.PreferencesPage>({
            build: (ref) => (items) => (
                <AdwPreferencesPage ref={ref}>
                    {withPopovers(items, (item) => (
                        <AdwPreferencesGroup key={item} title={item} />
                    ))}
                </AdwPreferencesPage>
            ),
            read: (page) => collectAt((index) => page.getGroup(index)).map((group) => group.getTitle()),
        }),
    ],
    [
        "AdwPreferencesGroup",
        checkOrder<Adw.PreferencesGroup>({
            build: (ref) => (items) => (
                <AdwPreferencesGroup ref={ref}>
                    {withPopovers(items, (item) => (
                        <AdwSwitchRow key={item} title={item} />
                    ))}
                </AdwPreferencesGroup>
            ),
            read: (group) =>
                [...walk(group)].filter((widget) => widget instanceof Adw.PreferencesRow).map((row) => row.getTitle()),
        }),
    ],
    [
        "GtkColumnView",
        checkOrder<Gtk.ColumnView>({
            build: (ref) => (items) => (
                <GtkColumnView ref={ref}>
                    {withPopovers(items, (item) => (
                        <GtkColumnViewColumn key={item} title={item} />
                    ))}
                </GtkColumnView>
            ),
            read: (view) =>
                [...view.getColumns()]
                    .filter((column) => column instanceof Gtk.ColumnViewColumn)
                    .map((column) => column.getTitle() ?? ""),
        }),
    ],
];

describe("host-config - children", () => {
    describe("adding children", () => {
        it("appends child to appendable widget (Box)", async () => {
            await renderLabelBox("Child");
            const label = await screen.findByText("Child");
            expect(label).toBeRooted();
        });

        it("sets child on single-child widget", async () => {
            await render(
                <GtkFrame>
                    <GtkLabel>Single Child</GtkLabel>
                </GtkFrame>,
            );

            const label = await screen.findByText("Single Child");
            expect(label).toBeRooted();
        });
    });

    describe("removing children", () => {
        it("removes child from parent", async () => {
            const { rerender } = await render(<RemovableChildBox shouldShowChild={true} />);
            await screen.findByText("Removable");
            await rerender(<RemovableChildBox shouldShowChild={false} />);
            expect(screen.queryByText("Removable")).toBeNull();
        });

        it("moves the focus out of a removed paned before detaching it", async () => {
            const viewRef = createRef<Gtk.TextView>();
            const panedRef = createRef<Gtk.Paned>();
            const view = (isEditing: boolean) => (
                <GtkBox>
                    <GtkButton label="Outside" />
                    {isEditing && (
                        <GtkPaned
                            ref={panedRef}
                            startChild={
                                <GtkScrolledWindow>
                                    <GtkTextView ref={viewRef} />
                                </GtkScrolledWindow>
                            }
                            endChild={<GtkLabel>Preview</GtkLabel>}
                        />
                    )}
                </GtkBox>
            );
            const { rerender } = await render(view(true));
            const paned = panedRef.current;
            viewRef.current?.grabFocus();
            expect(viewRef.current).toHaveFocus();
            await rerender(view(false));
            expect(paned?.getFocusChild()).toBeNull();
            expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Outside" })).toHaveFocus();
        });

        it.each([
            ["removed", { hasDelete: false }],
            ["hidden", { isVisible: false }],
            ["hidden by an Activity", { mode: "hidden" as const }],
        ])("moves the focus past a closed bottom sheet when the focused widget is %s", async (_way, next) => {
            const { rerender } = await render(<SheetPage hasAdd />);
            const root = grabbedRoot("Delete");
            await rerender(<SheetPage hasAdd {...next} />);
            await waitFor(() => {
                expect(root.getFocus()).toBe(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Add" }));
            });
        });

        it.each([
            ["removed", { hasDelete: false }],
            ["hidden", { isVisible: false }],
        ])("clears the focus when the only focusable widget is %s beside a closed bottom sheet", async (_way, next) => {
            const { rerender } = await render(<SheetPage />);
            const root = grabbedRoot("Delete");
            await rerender(<SheetPage {...next} />);
            await waitFor(() => {
                expect(root.getFocus()).toBeNull();
            });
        });

        it("moves the focus past a closed bottom sheet when the popover around it closes", async () => {
            const popoverRef = createRef<Gtk.Popover>();
            const view = (isOpen: boolean) => (
                <AdwBottomSheet sheet={<GtkLabel>Sheet</GtkLabel>}>
                    <GtkBox>
                        <GtkBox>
                            <GtkPopover ref={popoverRef} visible={isOpen}>
                                <GtkButton label="Delete" />
                            </GtkPopover>
                        </GtkBox>
                        <GtkButton label="Add" />
                    </GtkBox>
                </AdwBottomSheet>
            );
            const { rerender } = await render(view(true));
            await waitFor(() => {
                expect(popoverRef.current?.getMapped()).toBe(true);
            });
            const root = grabbedRoot("Delete");
            await rerender(view(false));
            await waitFor(() => {
                expect(root.getFocus()).toBe(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Add" }));
            });
        });

        it("clears child on single-child widget", async () => {
            const { rerender } = await render(<RemovableChildFrame shouldShowChild={true} />);
            await screen.findByText("Child");
            await rerender(<RemovableChildFrame shouldShowChild={false} />);
            expect(screen.queryByText("Child")).toBeNull();
        });
    });

    describe("inserting children", () => {
        it("inserts child before sibling", async () => {
            const boxRef = createRef<Gtk.Box>();
            const { rerender } = await renderChildren(["A", "C"], buildLabelBox(boxRef));
            expect(getLabelTexts(boxRef)).toEqual(["A", "C"]);
            await rerender(["A", "B", "C"]);
            expect(getLabelTexts(boxRef)).toEqual(["A", "B", "C"]);
        });

        it("appends a child after existing siblings", async () => {
            const boxRef = createRef<Gtk.Box>();
            const { rerender } = await renderChildren(["A", "B"], buildLabelBox(boxRef));
            await rerender(["A", "B", "C"]);
            expect(getLabelTexts(boxRef)).toEqual(["A", "B", "C"]);
        });
    });

    describe("root level widgets", () => {
        it("renders root level window", async () => {
            await renderApplication(<GtkApplicationWindow title="Root Container" />);
            await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Root Container" });
            expect(await screen.findAllByRole(Gtk.AccessibleRole.WINDOW)).toHaveLength(1);
        });

        it("removes root level window", async () => {
            const { rerender } = await renderApplication(<GtkApplicationWindow title="Window" />);
            await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Window" });
            await rerender(null);

            await waitFor(() => {
                expect(screen.queryByRole(Gtk.AccessibleRole.WINDOW, { name: "Window" })).toBeNull();
            });
        });

        it("adds a root window while preserving the existing window", async () => {
            const { rerender } = await renderApplication(titledWindows(["First"]));
            const first = await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "First" });
            await rerender(titledWindows(["Second", "First"]));
            expect(await screen.findAllByRole(Gtk.AccessibleRole.WINDOW)).toHaveLength(2);
            expect(screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "First" })).toBe(first);
            expect(screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Second" })).toBeRooted();
        });
    });

    describe("child ordering", () => {
        it("maintains correct order after multiple operations", async () => {
            const { boxRef, rerender } = await renderOrderedLabelBox();
            await rerender(["A", "D", "B", "C"]);
            expect(getLabelTexts(boxRef)).toEqual(["A", "D", "B", "C"]);
            await rerender(["D", "C"]);
            expect(getLabelTexts(boxRef)).toEqual(["D", "C"]);
        });

        it("handles reordering via key changes", async () => {
            const { boxRef, rerender } = await renderOrderedLabelBox();
            await rerender(["C", "B", "A"]);
            expect(getLabelTexts(boxRef)).toEqual(["C", "B", "A"]);
        });
    });

    describe("scoped queries with within", () => {
        it("queries within a specific container", async () => {
            const containerRef = createRef<Gtk.Box>();

            await renderVerticalBox(
                <>
                    <GtkBox ref={containerRef}>
                        <GtkButton label="Inner Button" />
                        <GtkLabel>Inner Label</GtkLabel>
                    </GtkBox>
                    <GtkButton label="Outer Button" />
                </>,
            );

            const container = containerRef.current as Gtk.Box;
            const withinContainer = within(container);
            const innerButton = await withinContainer.findByRole(Gtk.AccessibleRole.BUTTON);
            expect(innerButton).toHaveTextContent("Inner Button");
            const buttons = await screen.findAllByRole(Gtk.AccessibleRole.BUTTON);
            expect(buttons).toHaveLength(2);
            const innerButtons = await withinContainer.findAllByRole(Gtk.AccessibleRole.BUTTON);
            expect(innerButtons).toHaveLength(1);
        });

        it("finds text within specific parent", async () => {
            const section1Ref = createRef<Gtk.Box>();
            const section2Ref = createRef<Gtk.Box>();

            await renderVerticalBox(
                <>
                    <GtkBox ref={section1Ref} orientation={Gtk.Orientation.VERTICAL}>
                        <GtkButton label="Title" />
                        <GtkButton label="Section 1 Content" />
                    </GtkBox>
                    <GtkBox ref={section2Ref} orientation={Gtk.Orientation.VERTICAL}>
                        <GtkButton label="Title" />
                        <GtkButton label="Section 2 Content" />
                    </GtkBox>
                </>,
            );

            const section1 = within(section1Ref.current as Gtk.Box);
            const section2 = within(section2Ref.current as Gtk.Box);
            const s1Content = await section1.findByText("Section 1 Content");
            const s2Content = await section2.findByText("Section 2 Content");
            expect(s1Content).toAppearBefore(s2Content);
            const allTitles = await screen.findAllByText("Title");
            expect(allTitles).toHaveLength(2);
        });
    });
});

describe("host-config - text instances", () => {
    it("renders text inside a label", async () => {
        await renderLabelBox("Hello World");
        const label = await screen.findByText("Hello World");
        expect(label).toBeRooted();
    });

    it("updates label text when string changes", async () => {
        const { rerender } = await render(<TextBox text="Initial" />);
        expect(await screen.findByText("Initial")).toHaveTextContent(/^Initial$/);
        await rerender(<TextBox text="Updated" />);
        expect(await screen.findByText("Updated")).toHaveTextContent(/^Updated$/);
    });

    it("renders an empty string child in a label", async () => {
        const ref = createRef<Gtk.Label>();
        const text = "";
        await render(<GtkLabel ref={ref}>{text}</GtkLabel>);
        expect(ref.current).toBeRooted();
        expect(ref.current?.getText()).toBe("");
    });

    it("handles unicode text", async () => {
        await renderLabelBox("你好世界 🌍 مرحبا");
        const unicodeLabel = await screen.findByText("你好世界 🌍 مرحبا");
        expect(unicodeLabel).toHaveTextContent("你好世界 🌍 مرحبا");
    });

    it("clears label text when text child removed", async () => {
        const { rerender } = await render(<OptionalTextBox shouldShowText={true} />);
        await screen.findByText("Removable Text");
        await rerender(<OptionalTextBox shouldShowText={false} />);
        expect(screen.queryByText("Removable Text")).toBeNull();
    });

    it("concatenates multiple text children in order", async () => {
        await render(
            <GtkLabel>
                {TEXT_SEGMENTS[0]}
                {TEXT_SEGMENTS[1]}
                {TEXT_SEGMENTS[2]}
            </GtkLabel>,
        );

        expect(await screen.findByText("FirstSecondThird")).toHaveTextContent(/^FirstSecondThird$/);
    });

    it("finds text with regex patterns", async () => {
        await renderVerticalBox(
            <>
                <GtkBox>
                    <GtkLabel>Error: File not found</GtkLabel>
                </GtkBox>
                <GtkBox>
                    <GtkLabel>Warning: Low memory</GtkLabel>
                </GtkBox>
                <GtkBox>
                    <GtkLabel>Info: Process complete</GtkLabel>
                </GtkBox>
            </>,
        );

        const errorMessage = await screen.findByText(/^Error:/);
        expect(errorMessage).toHaveTextContent("Error: File not found");
        const warningMessage = await screen.findByText(/^Warning:/);
        expect(warningMessage).toHaveTextContent("Warning: Low memory");
        const allMessages = await screen.findAllByText(/Error:|Warning:|Info:/);
        expect(allMessages).toHaveLength(3);
    });
});

describe("host-config - child restrictions", () => {
    it("throws for a child no behavior claims", async () => {
        await expectRenderToThrow(verticalBox(<GtkAdjustment value={0} lower={0} upper={100} />));
    });

    it("throws for a widget a named-slot container takes only through a prop", async () => {
        await expectRenderToThrow(
            <GtkPaned>
                <GtkLabel>Start</GtkLabel>
            </GtkPaned>,
        );
    });

    it("sets a slot prop child no behavior claims as a property", async () => {
        const panedRef = createRef<Gtk.Paned>();
        const labelRef = createRef<Gtk.Label>();
        await render(<GtkPaned ref={panedRef} startChild={<GtkLabel ref={labelRef}>Start</GtkLabel>} />);
        expect(labelRef.current).not.toBeNull();
        expect(panedRef.current?.getStartChild()).toBe(labelRef.current);
    });
});

describe("host-config - text restrictions", () => {
    it("throws for text outside a label or text buffer", async () => {
        await expectRenderToThrow(verticalBox("nope"));
    });

    it("throws for text in a stack page", async () => {
        await expectRenderToThrow(<StackPageText text="nope" />);
    });

    it("throws for text a later commit adds to a stack page", async () => {
        const { rerender } = await render(<StackPageText text={null} />);
        await expect(rerender(<StackPageText text="nope" />)).rejects.toThrow();
    });

    it("throws for text passed as an element-valued prop", async () => {
        await expectRenderToThrow(<GtkPaned startChild={<>nope</>} />);
    });

    it("renders text in a label or text buffer passed as an element-valued prop", async () => {
        const view = createRef<Gtk.TextView>();
        await render(
            <GtkPaned
                startChild={<GtkLabel>Start</GtkLabel>}
                endChild={<GtkTextView ref={view} buffer={<GtkTextBuffer>End</GtkTextBuffer>} />}
            />,
        );
        expect(await screen.findByText("Start")).toBeRooted();
        expect(getBufferText(getTextBuffer(view))).toBe("End");
    });
});

describe("reorder op - containers with native index reorder", () => {
    describe("AdwCarousel", () => {
        it("moves a child to the front", async () => {
            expect(await reorderAndRead(CAROUSEL_CASE, ["A", "B", "C"], ["C", "A", "B"])).toEqual(["C", "A", "B"]);
        });

        it("moves a child to the back", async () => {
            expect(await reorderAndRead(CAROUSEL_CASE, ["A", "B", "C"], ["B", "C", "A"])).toEqual(["B", "C", "A"]);
        });

        it("reverses order", async () => {
            expect(await reorderAndRead(CAROUSEL_CASE, ["A", "B", "C", "D"], ["D", "C", "B", "A"])).toEqual([
                "D",
                "C",
                "B",
                "A",
            ]);
        });

        it("preserves the child instance across a reorder", async () => {
            const ref = createRef<Adw.Carousel>();
            const { rerender } = await renderChildren(["A", "B", "C"], buildCarousel(ref));
            const carousel = ref.current as Adw.Carousel;
            const before = carousel.getNthPage(0);
            await rerender(["B", "C", "A"]);
            const moved = carouselLabels(carousel).indexOf("A");
            expect(carousel.getNthPage(moved)).toBe(before);
        });
    });

    describe("GtkNotebook", () => {
        it("moves a page to the front", async () => {
            expect(await reorderAndRead(NOTEBOOK_CASE, ["A", "B", "C"], ["C", "A", "B"])).toEqual(["C", "A", "B"]);
        });

        it("moves a page to the back", async () => {
            expect(await reorderAndRead(NOTEBOOK_CASE, ["A", "B", "C"], ["B", "C", "A"])).toEqual(["B", "C", "A"]);
        });

        it("reverses order", async () => {
            expect(await reorderAndRead(NOTEBOOK_CASE, ["A", "B", "C", "D"], ["D", "C", "B", "A"])).toEqual([
                "D",
                "C",
                "B",
                "A",
            ]);
        });
    });

    describe("AdwTabView (page-based reorder via adopted arg)", () => {
        it("moves a page to the front", async () => {
            expect(await reorderAndRead(TAB_VIEW_CASE, ["A", "B", "C"], ["C", "A", "B"])).toEqual(["C", "A", "B"]);
        });

        it("reverses order", async () => {
            expect(await reorderAndRead(TAB_VIEW_CASE, ["A", "B", "C", "D"], ["D", "C", "B", "A"])).toEqual([
                "D",
                "C",
                "B",
                "A",
            ]);
        });

        it("removes a middle page via closePage", async () => {
            expect(await reorderAndRead(TAB_VIEW_CASE, ["A", "B", "C"], ["A", "C"])).toEqual(["A", "C"]);
        });

        it("reorders and removes together", async () => {
            expect(await reorderAndRead(TAB_VIEW_CASE, ["A", "B", "C", "D"], ["D", "A", "C"])).toEqual(["D", "A", "C"]);
        });
    });
});

describe("reorder op - containers whose children stay in the window", () => {
    it.each(INSERTING_CONTAINERS)("keeps the later children of %s in it when one is added", async (_name, wrap) => {
        const ref = createRef<Gtk.Box>();
        const { rerender } = await renderChildren(["B", "D"], buildGroups(wrap, ref));
        const container = ref.current as Gtk.Box;
        const parentNotifications = getGroups(container).map(countParentNotifications);
        await rerender(["A", "B", "C", "D"]);

        expect(getGroupTitles(container)).toEqual(["A", "B", "C", "D"]);
        expect(parentNotifications.map((count) => count())).toEqual([0, 0]);
    });

    describe.each(IN_PLACE_CONTAINERS)("%s", (_name, wrap) => {
        it.each([[["B", "C", "D", "A"]], [["D", "A", "B", "C"]], [["D", "C", "B", "A"]], [["D", "X", "C", "Y", "A"]]])(
            "keeps the children it moves for %j",
            async (next) => {
                const ref = createRef<Gtk.Box>();
                const { rerender } = await renderChildren(["A", "B", "C", "D"], buildGroups(wrap, ref));
                const container = ref.current as Gtk.Box;
                const kept = getGroups(container).filter((group) => next.includes(group.getTitle()));
                const parentNotifications = kept.map(countParentNotifications);
                await rerender(next);

                expect(getGroupTitles(container)).toEqual(next);
                expect(parentNotifications.map((count) => count())).toEqual(kept.map(() => 0));
            },
        );

        it("counts its children the same in a model of them once the first one moves", async () => {
            const ref = createRef<Gtk.Box>();
            const { rerender } = await renderChildren(["A", "B", "C"], buildGroups(wrap, ref));
            const [first] = getGroups(ref.current as Gtk.Box);
            const children = first?.getParent()?.observeChildren();
            expect(children?.getNItems()).toBe(3);
            await rerender(["B", "C", "A"]);

            expect(children?.getNItems()).toBe(3);
        });
    });

    it("takes only the group that moves out of a preferences page, and keeps the focus in it", async () => {
        const ref = createRef<Adw.PreferencesPage>();
        const { rerender } = await renderChildren(["A", "B", "C"], (titles) => (
            <AdwPreferencesPage ref={ref}>
                {titles.map((title) => (
                    <AdwPreferencesGroup key={title} title={title}>
                        <GtkButton label={`Edit ${title}`} />
                    </AdwPreferencesGroup>
                ))}
            </AdwPreferencesPage>
        ));
        const page = ref.current as Adw.PreferencesPage;
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Edit A" });
        button.grabFocus();
        const parentNotifications = getGroups(page).slice(1).map(countParentNotifications);
        await rerender(["B", "C", "A"]);

        expect(getGroupTitles(page)).toEqual(["B", "C", "A"]);
        expect(parentNotifications.map((count) => count())).toEqual([0, 0]);
        expect(page.getRoot()?.getFocus()).toBe(button);
    });

    it("keeps an overlay's child below the overlays added and moved before others", async () => {
        const ref = createRef<Gtk.Overlay>();
        const { rerender } = await renderChildren(["B", "C"], (items) => (
            <GtkOverlay ref={ref} overlay={items.map(labelChild)}>
                <GtkLabel label="Base" />
            </GtkOverlay>
        ));
        await rerender(["C", "A", "B"]);

        expect(directLabels(ref.current as Gtk.Overlay)).toEqual(["Base", "C", "A", "B"]);
    });

    it("keeps the context of a GL area when an overlay is added below it", async () => {
        const log: string[] = [];
        const { rerender } = await renderChildren(["Area"], (items) => (
            <GtkOverlay
                overlay={items.map((item) =>
                    item === "Area" ? (
                        <GtkGLArea
                            key={item}
                            onRealize={() => {
                                log.push("realize");
                            }}
                            onUnrealize={() => {
                                log.push("unrealize");
                            }}
                        />
                    ) : (
                        labelChild(item)
                    ),
                )}
            />
        ));
        await rerender(["Ruler", "Area"]);

        expect(log).toEqual(["realize"]);
    });
});

describe("host-config - fragment refs", () => {
    it("refuses a ref on a Fragment with an error of its own", async () => {
        const failure = render(
            <GtkBox>
                <Fragment ref={createRef<FragmentInstance>()}>
                    <GtkLabel label="Mine" />
                </Fragment>
            </GtkBox>,
        );

        await expect(failure).rejects.toThrow();
        await expect(failure).rejects.not.toBeInstanceOf(TypeError);
    });
});

describe("reinsert fallback - add/remove container without insert", () => {
    it("removes a middle row", async () => {
        await expectRebuiltTitles(["A", "B", "C"], ["A", "C"]);
    });

    it("inserts a row in the middle via full rebuild", async () => {
        await expectRebuiltTitles(["A", "B", "C"], ["A", "X", "B", "C"]);
    });

    it("reverses row order via full rebuild", async () => {
        await expectRebuiltTitles(["A", "B", "C"], ["C", "B", "A"]);
    });

    it("removes and reorders together via full rebuild", async () => {
        await expectRebuiltTitles(["A", "B", "C", "D"], ["D", "A", "C"]);
    });

    it.each([
        [["H", "X", "B", "A", "D", "Y", "F", "G"]],
        [["B", "D", "F", "X", "A", "C", "E", "H"]],
        [["X", "G", "F", "E", "D", "Y", "C", "B"]],
        [["A", "C", "B", "Y", "E", "D", "G", "F", "X"]],
    ])("keeps the order of inserts, moves and removals made in one commit: %j", async (rebuilt) => {
        await expectRebuiltTitles(["A", "B", "C", "D", "E", "F", "G", "H"], rebuilt);
    });

    it("re-adds each row after the first insertion once for a commit that inserts several", async () => {
        const ref = createRef<Adw.PreferencesGroup>();
        const { rerender } = await renderChildren(["A", "B", "C", "D", "E", "F"], buildGroup(ref));
        const parentNotifications = getRows(ref).map(countParentNotifications);
        await rerender(["A", "X", "B", "C", "Y", "D", "E", "Z", "F"]);

        expect(getRowTitles(ref)).toEqual(["A", "X", "B", "C", "Y", "D", "E", "Z", "F"]);
        expect(parentNotifications.map((count) => count())).toEqual([0, 2, 2, 2, 2, 2]);
    });
});

describe("placement in a slot that several behaviors share", () => {
    it("keeps a widget anchored before a text view's buffer", async () => {
        const viewRef = createRef<Gtk.TextView>();
        const buttonRef = createRef<Gtk.Button>();
        const view = (anchor: Gtk.TextChildAnchor | null) => (
            <GtkTextView ref={viewRef}>
                {anchor && <GtkButton ref={buttonRef} label="Anchored" textChildAnchor={anchor} />}
                <GtkTextBuffer />
            </GtkTextView>
        );
        const { rerender } = await render(view(null));
        const buffer = getTextBuffer(viewRef);
        const anchor = buffer.createChildAnchor(buffer.getEndIter());
        await rerender(view(anchor));

        expect(anchor.getWidgets()).toEqual([buttonRef.current]);
    });

    describe.each(POPOVER_CASES)("%s with popovers", (_name, check) => {
        it.each([
            [
                ["A", "p1", "B", "C"],
                ["p0", "A", "R", "p1", "C", "B", "S"],
            ],
            [
                ["A", "B", "p1", "C"],
                ["C", "p2", "B", "X", "A", "p1"],
            ],
            [
                ["p1", "A", "p2", "B", "C"],
                ["B", "p3", "A", "p2", "Y", "p1", "C"],
            ],
            [
                ["A", "p1", "B"],
                ["A", "p1", "X", "B"],
            ],
            [
                ["p1", "A", "B"],
                ["p1", "A", "X", "B"],
            ],
        ])("keeps the other children in order around popovers: %j then %j", async (initial, next) => {
            expect(await check(initial, next)).toEqual([
                initial.filter((item) => !isPopover(item)),
                next.filter((item) => !isPopover(item)),
            ]);
        });
    });
});

describe("a write that throws while React commits", () => {
    it.each<[string, ReactNode, ReactNode]>([
        ["a prop of an element React updates", <GtkLabel label="Before" />, <GtkLabel label={notText as string} />],
        [
            "a handler of an element React updates",
            <GtkButton label="Before" />,
            <GtkButton {...{ onNotASignal: vi.fn() }} label="Before" />,
        ],
        ["a default prop of an element React inserts", <GtkBox />, <GtkEntry defaultText={notText as string} />],
        [
            "a handler of a parent-owned element React inserts",
            <GtkBox />,
            <GtkSourceView completion={<GtkSourceCompletion {...{ onNotASignal: vi.fn() }} pageSize={3} />} />,
        ],
    ])("reaches the nearest error boundary once for %s", async (_name, before, failing) => {
        const onCaughtError = vi.fn();
        const onLayout = vi.fn();
        const { rerender } = await render(<Boundary>{before}</Boundary>, { onCaughtError });
        await rerender(
            <Boundary>
                {failing}
                <LayoutEffect onLayout={onLayout} />
            </Boundary>,
        );

        expect(screen.getByText("Recovered")).toBeVisible();
        expect(onLayout).toHaveBeenCalledOnce();

        await rerender(<GtkLabel label="Again" />);

        expect(screen.getByText("Again")).toBeVisible();
        expect(onCaughtError).toHaveBeenCalledOnce();
    });

    it("reaches an error boundary React inserts with it for a widget prop its property refuses", async () => {
        const onCaughtError = vi.fn();
        await render(
            <Boundary>
                <AdwNavigationSplitView {...untyped({ content: new Gtk.Label({ label: "Not a page" }) })} />
            </Boundary>,
            { onCaughtError },
        );

        expect(screen.getByText("Recovered")).toBeVisible();
        expect(onCaughtError).toHaveBeenCalledOnce();
    });

    it("renders again after a default prop write throws outside an error boundary", async () => {
        const { rerender } = await render(<GtkBox />);

        await expect(rerender(<GtkEntry defaultText={notText as string} />)).rejects.toThrow(TypeError);
        await rerender(<GtkLabel label="Again" />);

        expect(screen.getByText("Again")).toBeVisible();
    });

    it("finishes the commit when a write for an element already on screen throws", async () => {
        const onLayout = vi.fn();
        const { rerender } = await render(<GtkLabel label="Label" accessibleLabel="Before" />);

        await expect(
            rerender(
                <>
                    <GtkLabel label="Label" accessibleLabel={notText as string} />
                    <LayoutEffect onLayout={onLayout} />
                </>,
            ),
        ).rejects.toThrow(TypeError);
        await rerender(<GtkLabel label="Again" />);

        expect(onLayout).toHaveBeenCalledOnce();
        expect(screen.getByText("Again")).toBeVisible();
    });
});

describe("a ref callback that throws while React commits", () => {
    it("finishes the commit when the callback for an element already on screen throws", async () => {
        const onLayout = vi.fn();
        const seenCells = new Set<Gtk.GridLayoutChild>();
        const refuseSecondCell = (cell: Gtk.GridLayoutChild | null): void => {
            if (cell !== null && seenCells.add(cell).size > 1) {
                throw new Error("The ref refuses a second layout child");
            }
        };
        const build = (layout: string, extra?: ReactNode) => (
            <>
                <GtkBox layoutManager={<GtkGridLayout key={layout} />}>
                    <GtkGridLayoutChild ref={refuseSecondCell} column={1}>
                        <GtkLabel label="Cell" />
                    </GtkGridLayoutChild>
                </GtkBox>
                {extra}
            </>
        );
        const { rerender } = await render(build("first"));

        await expect(rerender(build("second", <LayoutEffect onLayout={onLayout} />))).rejects.toThrow();
        await rerender(<GtkLabel label="Again" />);

        expect(onLayout).toHaveBeenCalledOnce();
        expect(screen.getByText("Again")).toBeVisible();
    });
});

describe("a render React abandons", () => {
    it.each<[string, () => ReactNode]>([
        ["a widget", () => <GtkButton {...untyped({ child: new Gtk.Label({ label: "Child" }), bogus: 1 })} />],
        ["a layout manager", () => <GtkBox {...untyped({ layoutManager: new Gtk.BoxLayout(), bogus: 1 })} />],
    ])("fails without a critical on an element given %s as a prop", async (_name, tree) => {
        const criticals = await collectCriticals(async () => {
            await expect(render(tree())).rejects.toThrow();
        });

        expect(criticals).toEqual([]);
    });

    it("gives a widget prop to the element React commits when it renders again", async () => {
        const child = new Gtk.Label({ label: "Child" });
        const button = createRef<Gtk.Button>();
        let attempts = 0;
        const FailingOnce = (): ReactNode => {
            attempts += 1;

            if (attempts === 1) {
                throw new Error("The first render fails");
            }

            return null;
        };
        const criticals = await collectCriticals(async () => {
            await render(
                <GtkBox>
                    <GtkButton ref={button} {...untyped({ child })} />
                    <FailingOnce />
                </GtkBox>,
            );
        });

        expect(criticals).toEqual([]);
        expect(button.current?.getChild()).toBe(child);
    });
});

describe("Root.unmount", () => {
    it("shuts the application down when the unmounted tree contains the application component", async () => {
        const appRef = createRef<Gtk.Application>();

        const { unmount } = await render(
            <GtkApplication
                ref={appRef}
                applicationId="org.gtkx.render-unmount"
                flags={Gio.ApplicationFlags.NON_UNIQUE}
            >
                <GtkApplicationWindow defaultWidth={50} defaultHeight={50} />
            </GtkApplication>,
            { container: rootElement },
        );

        const app = appRef.current;

        if (!app) {
            throw new Error("application was not captured");
        }

        let shutdownCount = 0;
        const shutdownHandler = (): void => {
            shutdownCount += 1;
        };
        app.on("shutdown", shutdownHandler);
        expect(app.getIsRegistered()).toBe(true);
        await unmount();
        expect(shutdownCount).toBe(1);
        expect(app.getIsRegistered()).toBe(false);
    });
});
