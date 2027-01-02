import type * as GObject from "@gtkx/gi/gobject";
import type { ReactElement, ReactNode, RefObject } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwBreakpoint,
    AdwBreakpointBin,
    AdwLayout,
    AdwMultiLayoutView,
    AdwNavigationPage,
    AdwNavigationView,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwShortcutsDialog,
    AdwShortcutsItem,
    AdwShortcutsSection,
    AdwSidebar,
    AdwSidebarItem,
    AdwSidebarSection,
    AdwTabPage,
    AdwTabView,
    AdwToggle,
    AdwToggleGroup,
    AdwViewStack,
    AdwViewStackPage,
    AdwViewSwitcher,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GListStore, GMenu, GMenuItem, GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import {
    GtkAssistant,
    GtkAssistantPage,
    GtkBox,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkEventControllerKey,
    GtkEveryFilter,
    GtkFilterListModel,
    GtkFixed,
    GtkFixedLayoutChild,
    GtkGestureClick,
    GtkGrid,
    GtkGridLayoutChild,
    GtkLabel,
    GtkListView,
    GtkMenuButton,
    GtkNoSelection,
    GtkNotebook,
    GtkNotebookPage,
    GtkPopover,
    GtkRevealer,
    GtkShortcut,
    GtkShortcutController,
    GtkSpinner,
    GtkStack,
    GtkStackPage,
    GtkStackSwitcher,
    GtkStringFilter,
    GtkTextBuffer,
    GtkTextChildAnchor,
    GtkTextMark,
    GtkTextTag,
    GtkTextTagTable,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { createPortal, flushSync, rootElement } from "@gtkx/react";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { Activity, createRef, Suspense, use, useLayoutEffect, useRef, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type BoundaryProps = { isHidden: boolean; children?: ReactNode };

type Kind = {
    name: string;
    build: (wrap: (content: ReactNode) => ReactElement) => ReactNode;
    read: () => unknown;
    shown: unknown;
    hidden: unknown;
};

type PagesProps = {
    page: string;
    onPage: (page: string) => void;
    renderPage: (name: string, wrapContent: (content: ReactNode) => ReactNode) => ReactNode;
};

type Tabs = { name: string; Pages: (props: PagesProps) => ReactNode };
type NamedPage = { text: string; isHidden: boolean };
type NamedPagesProps = { pages: NamedPage[]; Boundary: (props: BoundaryProps) => ReactNode };

const pending = new Promise<never>(() => undefined);
const box = createRef<Gtk.Box>();
const buffer = createRef<Gtk.TextBuffer>();
const mark = createRef<Gtk.TextMark>();
const tags = createRef<Gtk.TextTagTable>();
const menu = createRef<Gio.Menu>();
const columns = createRef<Gtk.ColumnView>();
const toggles = createRef<Adw.ToggleGroup>();
const section = createRef<Adw.SidebarSection>();
const shortcuts = createRef<Gtk.ShortcutController>();
const actions = createRef<Gio.SimpleActionGroup>();
const filter = createRef<Gtk.EveryFilter>();
const store = createRef<Gio.ListStore>();
const list = createRef<Gtk.ListView>();
const click = createRef<Gtk.GestureClick>();
const PAGE_NAMES = ["Day", "Week", "Month"];

const Pending = ({ isPending }: { isPending: boolean }) => {
    if (isPending) {
        use(pending);
    }

    return null;
};

const ActivityBoundary = ({ isHidden, children }: BoundaryProps) => (
    <Activity mode={isHidden ? "hidden" : "visible"}>{children}</Activity>
);

const SuspenseBoundary = ({ isHidden, children }: BoundaryProps) => (
    <Suspense fallback={null}>
        {children}
        <Pending isPending={isHidden} />
    </Suspense>
);

const BOUNDARIES = [
    { boundary: "an Activity", Boundary: ActivityBoundary },
    { boundary: "a Suspense boundary", Boundary: SuspenseBoundary },
];

const mounted = <T,>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("Expected the element to be mounted");
    }

    return ref.current;
};

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

const items = (model: Gio.ListModel | null): GObject.Object[] =>
    Array.from({ length: model?.getNItems() ?? 0 }, (_, index) => model?.getItem(index) ?? null).filter(
        (item) => item !== null,
    );

const visibleTitles = <T extends GObject.Object & { title: string | null; visible: boolean }>(
    model: Gio.ListModel | null,
): (string | null)[] => items(model).flatMap((item) => ((item as T).visible ? [(item as T).title] : []));

const menuLabels = (menu: Gio.MenuModel): (string | undefined)[] =>
    Array.from(
        { length: menu.getNItems() },
        (_, index) => menu.getItemAttributeValue(index, Gio.MENU_ATTRIBUTE_LABEL, null)?.dupString()[0],
    );

const tagNames = (table: Gtk.TextTagTable): (string | null)[] => {
    const held: Gtk.TextTag[] = [];

    table.foreach((tag) => {
        held.push(tag);
    });

    return held.toSorted((first, second) => first.getPriority() - second.getPriority()).map((tag) => tag.name);
};

const taggedView = (tableTags: ReactNode, content?: ReactNode) => (
    <GtkTextView
        buffer={
            <GtkTextBuffer ref={buffer} tagTable={<GtkTextTagTable ref={tags}>{tableTags}</GtkTextTagTable>}>
                {content}
            </GtkTextBuffer>
        }
    />
);

const controllerNames = (widget: Gtk.Widget): (string | null)[] =>
    items(widget.observeControllers())
        .map((controller) => (controller as Gtk.EventController).name)
        .filter((name) => name !== null);

const bufferText = (buffer: Gtk.TextBuffer): string => buffer.text;
const isMapped = (text: string) => (): boolean => screen.queryByText(text, { as: Gtk.Label })?.getMapped() ?? false;

const KINDS: Kind[] = [
    {
        name: "text in a label",
        build: (wrap) => (
            <GtkLabel name="total">
                Total
                {wrap(" (3 overdue)")}
            </GtkLabel>
        ),
        read: () => screen.getByName("total", { as: Gtk.Label }).label,
        shown: "Total (3 overdue)",
        hidden: "Total",
    },
    {
        name: "text in a text buffer",
        build: (wrap) => (
            <GtkTextView buffer={<GtkTextBuffer ref={buffer}>Total{wrap(" (3 overdue)")}.</GtkTextBuffer>} />
        ),
        read: () => bufferText(mounted(buffer)),
        shown: "Total (3 overdue).",
        hidden: "Total.",
    },
    {
        name: "a text tag",
        build: (wrap) => (
            <GtkTextView
                buffer={
                    <GtkTextBuffer ref={buffer}>
                        Total
                        {wrap(
                            <GtkTextTag name="late">
                                {" ("}
                                <GtkTextTag name="count">3</GtkTextTag>
                                {" overdue)"}
                            </GtkTextTag>,
                        )}
                        .
                    </GtkTextBuffer>
                }
            />
        ),
        read: () => bufferText(mounted(buffer)),
        shown: "Total (3 overdue).",
        hidden: "Total.",
    },
    {
        name: "a text tag in a tag table",
        build: (wrap) => (
            <GtkTextView
                buffer={
                    <GtkTextBuffer
                        tagTable={
                            <GtkTextTagTable ref={tags}>
                                <GtkTextTag name="link" />
                                {wrap(<GtkTextTag name="match" />)}
                                <GtkTextTag name="error" />
                            </GtkTextTagTable>
                        }
                    />
                }
            />
        ),
        read: () => tagNames(mounted(tags)),
        shown: ["link", "match", "error"],
        hidden: ["link", "error"],
    },
    {
        name: "a widget at a text anchor",
        build: (wrap) => (
            <GtkTextView
                buffer={
                    <GtkTextBuffer>
                        Total
                        {wrap(
                            <GtkTextChildAnchor>
                                <GtkLabel label="Details" />
                            </GtkTextChildAnchor>,
                        )}
                    </GtkTextBuffer>
                }
            />
        ),
        read: isMapped("Details"),
        shown: true,
        hidden: false,
    },
    {
        name: "a widget at an anchor in a text tag",
        build: (wrap) => (
            <GtkTextView
                buffer={
                    <GtkTextBuffer>
                        Total
                        {wrap(
                            <GtkTextTag name="late">
                                <GtkTextChildAnchor>
                                    <GtkLabel label="Details" />
                                </GtkTextChildAnchor>
                            </GtkTextTag>,
                        )}
                    </GtkTextBuffer>
                }
            />
        ),
        read: isMapped("Details"),
        shown: true,
        hidden: false,
    },
    {
        name: "a text mark",
        build: (wrap) => (
            <GtkTextView
                buffer={
                    <GtkTextBuffer ref={buffer}>Total{wrap(<GtkTextMark name="here" ref={mark} />)}.</GtkTextBuffer>
                }
            />
        ),
        read: () => {
            const held = mounted(buffer).getMark("here");

            return held === null ? null : mounted(buffer).getIterAtMark(held).getOffset();
        },
        shown: 5,
        hidden: null,
    },
    {
        name: "the widget of a grid layout child",
        build: (wrap) => (
            <GtkGrid>
                {wrap(
                    <GtkGridLayoutChild column={1} row={0}>
                        <GtkLabel label="In a cell" />
                    </GtkGridLayoutChild>,
                )}
            </GtkGrid>
        ),
        read: isMapped("In a cell"),
        shown: true,
        hidden: false,
    },
    {
        name: "the widget of a fixed layout child",
        build: (wrap) => (
            <GtkFixed>
                {wrap(
                    <GtkFixedLayoutChild>
                        <GtkLabel label="In place" />
                    </GtkFixedLayoutChild>,
                )}
            </GtkFixed>
        ),
        read: isMapped("In place"),
        shown: true,
        hidden: false,
    },
    {
        name: "the content of an assistant page",
        build: (wrap) => (
            <GtkAssistant>
                {wrap(
                    <GtkAssistantPage title="First">
                        <GtkLabel label="First step" />
                    </GtkAssistantPage>,
                )}
            </GtkAssistant>
        ),
        read: isMapped("First step"),
        shown: true,
        hidden: false,
    },
    {
        name: "the content of a tab page",
        build: (wrap) => (
            <AdwTabView>
                {wrap(
                    <AdwTabPage title="Files">
                        <GtkLabel label="All files" />
                    </AdwTabPage>,
                )}
            </AdwTabView>
        ),
        read: isMapped("All files"),
        shown: true,
        hidden: false,
    },
    {
        name: "the content of a layout",
        build: (wrap) => (
            <AdwMultiLayoutView>
                {wrap(
                    <AdwLayout name="wide">
                        <GtkLabel label="Wide" />
                    </AdwLayout>,
                )}
            </AdwMultiLayoutView>
        ),
        read: isMapped("Wide"),
        shown: true,
        hidden: false,
    },
    {
        name: "a menu item",
        build: (wrap) => (
            <GtkMenuButton
                menuModel={
                    <GMenu ref={menu}>
                        <GMenuItem label="Open" />
                        {wrap(<GMenuItem label="Delete" />)}
                        <GMenuItem label="Close" />
                    </GMenu>
                }
            />
        ),
        read: () => menuLabels(mounted(menu)),
        shown: ["Open", "Delete", "Close"],
        hidden: ["Open", "Close"],
    },
    {
        name: "a column",
        build: (wrap) => (
            <GtkColumnView ref={columns}>
                <GtkColumnViewColumn title="Name" />
                {wrap(<GtkColumnViewColumn title="Size" />)}
                <GtkColumnViewColumn title="Date" />
            </GtkColumnView>
        ),
        read: () => visibleTitles<Gtk.ColumnViewColumn>(mounted(columns).columns),
        shown: ["Name", "Size", "Date"],
        hidden: ["Name", "Date"],
    },
    {
        name: "a toggle",
        build: (wrap) => (
            <AdwToggleGroup ref={toggles}>
                <AdwToggle name="day" label="Day" />
                {wrap(<AdwToggle name="week" label="Week" />)}
                <AdwToggle name="month" label="Month" />
            </AdwToggleGroup>
        ),
        read: () => items(mounted(toggles).toggles).map((toggle) => (toggle as Adw.Toggle).label),
        shown: ["Day", "Week", "Month"],
        hidden: ["Day", "Month"],
    },
    {
        name: "a sidebar section",
        build: (wrap) => (
            <AdwSidebar>
                <AdwSidebarSection title="Places">
                    <AdwSidebarItem title="Home" />
                </AdwSidebarSection>
                {wrap(
                    <AdwSidebarSection title="Drives">
                        <AdwSidebarItem title="Backup" />
                    </AdwSidebarSection>,
                )}
            </AdwSidebar>
        ),
        read: () => ["Places", "Home", "Drives", "Backup"].filter((title) => isMapped(title)()),
        shown: ["Places", "Home", "Drives", "Backup"],
        hidden: ["Places", "Home"],
    },
    {
        name: "a sidebar item",
        build: (wrap) => (
            <AdwSidebar>
                <AdwSidebarSection ref={section}>
                    <AdwSidebarItem title="Home" />
                    {wrap(<AdwSidebarItem title="Music" />)}
                    <AdwSidebarItem title="Trash" />
                </AdwSidebarSection>
            </AdwSidebar>
        ),
        read: () => visibleTitles<Adw.SidebarItem>(mounted(section).items),
        shown: ["Home", "Music", "Trash"],
        hidden: ["Home", "Trash"],
    },
    {
        name: "an event controller",
        build: (wrap) => <GtkBox ref={box} controllers={wrap(<GtkGestureClick ref={click} name="open" />)} />,
        read: () =>
            items(mounted(box).observeControllers()).some(
                (controller) => (controller as Gtk.EventController).name === "open",
            ),
        shown: true,
        hidden: false,
    },
    {
        name: "a shortcut",
        build: (wrap) => (
            <GtkBox
                controllers={
                    <GtkShortcutController ref={shortcuts}>
                        {wrap(
                            <GtkShortcut
                                trigger={Gtk.ShortcutTrigger.parseString("<Control>k")}
                                action={Gtk.ShortcutAction.parseString("activate")}
                            />,
                        )}
                    </GtkShortcutController>
                }
            />
        ),
        read: () => mounted(shortcuts).getNItems(),
        shown: 1,
        hidden: 0,
    },
    {
        name: "an action",
        build: (wrap) => (
            <GtkBox
                actionGroups={
                    <GSimpleActionGroup ref={actions} prefix="doc" actions={wrap(<GSimpleAction name="save" />)} />
                }
            />
        ),
        read: () => mounted(actions).listActions(),
        shown: ["save"],
        hidden: [],
    },
    {
        name: "a filter",
        build: (wrap) => (
            <GtkListView
                model={
                    <GtkNoSelection
                        model={
                            <GtkFilterListModel
                                filter={
                                    <GtkEveryFilter ref={filter}>
                                        <GtkStringFilter />
                                        {wrap(<GtkStringFilter />)}
                                    </GtkEveryFilter>
                                }
                            />
                        }
                    />
                }
            />
        ),
        read: () => mounted(filter).getNItems(),
        shown: 2,
        hidden: 1,
    },
    {
        name: "a list store item",
        build: (wrap) => (
            <GtkListView
                model={
                    <GtkNoSelection
                        model={
                            <GListStore ref={store}>
                                <GSimpleAction name="open" />
                                {wrap(<GSimpleAction name="save" />)}
                                <GSimpleAction name="close" />
                            </GListStore>
                        }
                    />
                }
            />
        ),
        read: () => items(mounted(store)).map((action) => (action as Gio.SimpleAction).name),
        shown: ["open", "save", "close"],
        hidden: ["open", "close"],
    },
    {
        name: "a model passed as a prop",
        build: (wrap) => <GtkListView ref={list} model={wrap(<GtkNoSelection />)} />,
        read: () => mounted(list).model instanceof Gtk.NoSelection,
        shown: true,
        hidden: false,
    },
];

const StackPages = ({ onPage, renderPage }: PagesProps) => {
    const [stack, setStack] = useState<Gtk.Stack | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkStackSwitcher stack={stack} />
            <GtkStack ref={setStack} onNotifyVisibleChildName={(name) => name !== null && onPage(name)}>
                {PAGE_NAMES.map((name) =>
                    renderPage(name, (content) => (
                        <GtkStackPage key={name} name={name} title={name}>
                            {content}
                        </GtkStackPage>
                    )),
                )}
            </GtkStack>
        </GtkBox>
    );
};

const ViewStackPages = ({ onPage, renderPage }: PagesProps) => {
    const [stack, setStack] = useState<Adw.ViewStack | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <AdwViewSwitcher stack={stack} />
            <AdwViewStack ref={setStack} onNotifyVisibleChildName={(name) => name !== null && onPage(name)}>
                {PAGE_NAMES.map((name) =>
                    renderPage(name, (content) => (
                        <AdwViewStackPage key={name} name={name} title={name}>
                            {content}
                        </AdwViewStackPage>
                    )),
                )}
            </AdwViewStack>
        </GtkBox>
    );
};

const NotebookPages = ({ onPage, renderPage }: PagesProps) => (
    <GtkNotebook onNotifyPage={(index) => onPage(PAGE_NAMES[index] ?? "")}>
        {PAGE_NAMES.map((name) =>
            renderPage(name, (content) => (
                <GtkNotebookPage key={name} tabLabel={name}>
                    {content}
                </GtkNotebookPage>
            )),
        )}
    </GtkNotebook>
);

const openPage = async (name: string): Promise<void> => {
    await userEvent.click(screen.getByRole(Gtk.AccessibleRole.TAB, { name }));
};

const DayStackPages = ({ pages, Boundary }: NamedPagesProps) => (
    <GtkStack visibleChildName="day">
        {pages.map(({ text, isHidden }) => (
            <Boundary key={text} isHidden={isHidden}>
                <GtkStackPage name="day">
                    <GtkLabel label={text} />
                </GtkStackPage>
            </Boundary>
        ))}
    </GtkStack>
);

const DayViewStackPages = ({ pages, Boundary }: NamedPagesProps) => (
    <AdwViewStack visibleChildName="day">
        {pages.map(({ text, isHidden }) => (
            <Boundary key={text} isHidden={isHidden}>
                <AdwViewStackPage name="day">
                    <GtkLabel label={text} />
                </AdwViewStackPage>
            </Boundary>
        ))}
    </AdwViewStack>
);

const DayLayouts = ({ pages, Boundary }: NamedPagesProps) => (
    <AdwMultiLayoutView layoutName="day">
        {pages.map(({ text, isHidden }) => (
            <Boundary key={text} isHidden={isHidden}>
                <AdwLayout name="day">
                    <GtkLabel label={text} />
                </AdwLayout>
            </Boundary>
        ))}
    </AdwMultiLayoutView>
);

const DayPreferencesPages = ({ pages, Boundary }: NamedPagesProps) => (
    <AdwPreferencesDialog visiblePageName="day" onNotifyVisiblePageName={() => undefined}>
        {pages.map(({ text, isHidden }) => (
            <Boundary key={text} isHidden={isHidden}>
                <AdwPreferencesPage name="day" title="Day">
                    <AdwPreferencesGroup>
                        <GtkLabel label={text} />
                    </AdwPreferencesGroup>
                </AdwPreferencesPage>
            </Boundary>
        ))}
    </AdwPreferencesDialog>
);

describe.each(BOUNDARIES)("inside $boundary", ({ Boundary }) => {
    it.each(KINDS)("hides $name and shows it again in its place", async ({ build, read, shown, hidden }) => {
        const view = (isHidden: boolean) => build((content) => <Boundary isHidden={isHidden}>{content}</Boundary>);
        const { rerender } = await render(view(false));
        expect(read()).toEqual(shown);

        const criticals = await collectCriticals(async () => {
            await rerender(view(true));
            expect(read()).toEqual(hidden);
            await rerender(view(false));
        });

        expect(read()).toEqual(shown);
        expect(criticals).toEqual([]);
    });
});

describe.each(BOUNDARIES)("the handlers of content that $boundary hides", ({ Boundary }) => {
    it("hear of a property the widget changes as it is hidden", async () => {
        const Details = ({ isOpen }: { isOpen: boolean }) => {
            const [isRevealed, setIsRevealed] = useState(true);

            return (
                <GtkRevealer name="details" revealChild={isOpen} onNotifyChildRevealed={setIsRevealed}>
                    {isRevealed && <GtkLabel label="Details" />}
                </GtkRevealer>
            );
        };

        const view = (isOpen: boolean, isHidden: boolean) => (
            <Boundary isHidden={isHidden}>
                <Details isOpen={isOpen} />
            </Boundary>
        );

        const { rerender } = await render(view(true, false), { areAnimationsEnabled: true });
        await rerender(view(false, false));
        await rerender(view(false, true));
        await rerender(view(false, false));
        const revealer = screen.getByName("details", { as: Gtk.Revealer });
        expect(revealer.getChildRevealed()).toBe(false);
        expect(revealer.getChild()).toBeNull();
    });

    it("run after its refs and layout effects when it is revealed", async () => {
        const log: string[] = [];

        const Panel = () => {
            const label = useRef<Gtk.Label>(null);

            useLayoutEffect(() => {
                log.push("layout effect");
            }, []);

            return (
                <GtkBox
                    onMap={() => {
                        log.push(`map, ref ${label.current === null ? "null" : "set"}`);
                    }}
                >
                    <GtkLabel ref={label} label="Panel" />
                </GtkBox>
            );
        };

        const view = (isHidden: boolean) => (
            <Boundary isHidden={isHidden}>
                <Panel />
            </Boundary>
        );

        const { rerender } = await render(view(false));
        await rerender(view(true));
        log.length = 0;
        await rerender(view(false));
        expect(log).toEqual(["layout effect", "map, ref set"]);
    });

    it("do not hear of the popover that hiding closes and revealing opens", async () => {
        const button = createRef<Gtk.MenuButton>();
        const onNotifyActive = vi.fn();
        const onNotifyVisible = vi.fn();

        const view = (isHidden: boolean) => (
            <Boundary isHidden={isHidden}>
                <GtkMenuButton
                    ref={button}
                    label="Menu"
                    onNotifyActive={onNotifyActive}
                    popover={
                        <GtkPopover onNotifyVisible={onNotifyVisible}>
                            <GtkLabel label="Content" />
                        </GtkPopover>
                    }
                />
            </Boundary>
        );

        const { rerender } = await render(view(false));
        await userEvent.click(mounted(button));
        expect(onNotifyActive).toHaveBeenCalledTimes(1);
        expect(onNotifyVisible).toHaveBeenCalledTimes(1);
        await rerender(view(true));
        await rerender(view(false));

        await waitFor(() => {
            expect(mounted(button).getActive()).toBe(true);
        });

        expect(onNotifyActive).toHaveBeenCalledTimes(1);
        expect(onNotifyVisible).toHaveBeenCalledTimes(1);
    });
});

describe("inside an Activity that mounts hidden", () => {
    it.each(KINDS)("keeps $name hidden until it is revealed", async ({ build, read, shown, hidden }) => {
        const view = (isHidden: boolean) =>
            build((content) => <ActivityBoundary isHidden={isHidden}>{content}</ActivityBoundary>);

        const { rerender } = await render(view(true));
        expect(read()).toEqual(hidden);
        await rerender(view(false));
        expect(read()).toEqual(shown);
    });
});

const TABS: Tabs[] = [
    { name: "GtkStack", Pages: StackPages },
    { name: "AdwViewStack", Pages: ViewStackPages },
    { name: "GtkNotebook", Pages: NotebookPages },
];

describe.each(TABS)("a page of $name", ({ Pages }) => {
    it.each([
        { place: "inside", isInside: true },
        { place: "around", isInside: false },
    ])("opens from its tab with an Activity $place each page", async ({ isInside }) => {
        const App = () => {
            const [page, setPage] = useState("Day");

            return (
                <Pages
                    page={page}
                    onPage={setPage}
                    renderPage={(name, wrap) => {
                        const mode = page === name ? "visible" : "hidden";
                        const view = <GtkLabel label={`${name} view`} />;

                        return isInside ? (
                            wrap(<Activity mode={mode}>{view}</Activity>)
                        ) : (
                            <Activity key={name} mode={mode}>
                                {wrap(view)}
                            </Activity>
                        );
                    }}
                />
            );
        };

        await render(<App />);
        expect(screen.getByText("Day view")).toBeVisible();

        for (const name of ["Week", "Day", "Month"]) {
            await openPage(name);
            expect(await screen.findByText(`${name} view`)).toBeVisible();
        }

        expect(screen.queryByText("Day view")).toBeNull();
    });

    it("keeps hidden content off screen when its tab opens, until it is revealed", async () => {
        const onPage = vi.fn();

        const view = (isHidden: boolean) => (
            <Pages
                page="Day"
                onPage={onPage}
                renderPage={(name, wrap) =>
                    wrap(
                        <Activity mode={isHidden && name === "Week" ? "hidden" : "visible"}>
                            <GtkLabel label={`${name} view`} />
                        </Activity>,
                    )
                }
            />
        );

        const { rerender } = await render(view(true));
        onPage.mockClear();
        await openPage("Week");
        expect(isMapped("Week view")()).toBe(false);
        await rerender(view(false));
        expect(screen.getByText("Week view")).toBeVisible();
        expect(onPage.mock.calls).toEqual([["Week"]]);
    });

    it("keeps a page closed whose content is revealed", async () => {
        const view = (isHidden: boolean) => (
            <Pages
                page="Day"
                onPage={() => undefined}
                renderPage={(name, wrap) =>
                    wrap(
                        <Activity mode={isHidden && name === "Week" ? "hidden" : "visible"}>
                            <GtkLabel label={`${name} view`} />
                        </Activity>,
                    )
                }
            />
        );

        const { rerender } = await render(view(true));
        await rerender(view(false));
        expect(isMapped("Week view")()).toBe(false);
        expect(screen.getByText("Day view")).toBeVisible();
    });

    it("stays open while its content suspends again", async () => {
        const onPage = vi.fn();
        const { promise, resolve } = Promise.withResolvers<void>();

        const Content = ({ name, isLoading }: { name: string; isLoading: boolean }) => {
            if (isLoading) {
                use(promise);
            }

            return <GtkLabel label={`${name} view`} />;
        };

        const view = (isLoading: boolean) => (
            <Pages
                page="Week"
                onPage={onPage}
                renderPage={(name, wrap) =>
                    wrap(
                        <Suspense fallback={<GtkLabel label={`Loading ${name}`} />}>
                            <Content name={name} isLoading={isLoading && name === "Week"} />
                        </Suspense>,
                    )
                }
            />
        );

        const { rerender } = await render(view(false));
        await openPage("Week");
        onPage.mockClear();
        const stderr = observeStderr();
        await rerender(view(true));
        expect(screen.getByText("Loading Week")).toBeVisible();
        expect(isMapped("Week view")()).toBe(false);
        resolve();
        expect(await screen.findByText("Week view")).toBeVisible();
        expect(screen.queryByText("Loading Week")).toBeNull();
        expect(onPage).not.toHaveBeenCalled();
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe("a page whose content is replaced", () => {
    it("stays the current page of a GtkNotebook", async () => {
        const onPage = vi.fn();

        const view = (isLoading: boolean) => (
            <GtkNotebook onNotifyPage={onPage}>
                {PAGE_NAMES.map((name) => (
                    <GtkNotebookPage key={name} tabLabel={name}>
                        {isLoading && name === "Week" ? <GtkSpinner /> : <GtkLabel label={`${name} view`} />}
                    </GtkNotebookPage>
                ))}
            </GtkNotebook>
        );

        const { rerender } = await render(view(true));
        await openPage("Week");
        onPage.mockClear();
        await rerender(view(false));
        expect(screen.getByText("Week view")).toBeVisible();
        expect(onPage).not.toHaveBeenCalled();
    });

    it("stays the current page of a GtkAssistant", async () => {
        const assistant = createRef<Gtk.Assistant>();

        const view = (isLoading: boolean) => (
            <GtkAssistant ref={assistant}>
                {PAGE_NAMES.map((name) => (
                    <GtkAssistantPage key={name} title={name} complete>
                        {isLoading && name === "Week" ? <GtkSpinner /> : <GtkLabel label={`${name} view`} />}
                    </GtkAssistantPage>
                ))}
            </GtkAssistant>
        );

        const { rerender } = await render(view(true));
        mounted(assistant).setCurrentPage(1);
        await rerender(view(false));
        expect(mounted(assistant).getCurrentPage()).toBe(1);
        expect(screen.getByText("Week view")).toBeVisible();
    });
});

const DAY_PAGES = [
    { name: "GtkStack", DayPages: DayStackPages },
    { name: "AdwViewStack", DayPages: DayViewStackPages },
    { name: "AdwMultiLayoutView", DayPages: DayLayouts },
    { name: "AdwPreferencesDialog", DayPages: DayPreferencesPages },
].flatMap((pages) => BOUNDARIES.map((boundary) => ({ ...pages, ...boundary })));

describe.each(DAY_PAGES)("a page of $name in $boundary", ({ DayPages, Boundary }) => {
    it.each([
        { place: "before", isBefore: true },
        { place: "after", isBefore: false },
    ])("gives its name to a new page $place it until it is revealed", async ({ isBefore }) => {
        const shown = [{ text: "Old", isHidden: false }];
        const added = { text: "New", isHidden: false };
        const hidden = { text: "Old", isHidden: true };
        const stderr = observeStderr();
        const { rerender } = await render(<DayPages pages={shown} Boundary={Boundary} />);

        const criticals = await collectCriticals(async () => {
            for (const pages of [isBefore ? [added, hidden] : [hidden, added], shown]) {
                await rerender(<DayPages pages={pages} Boundary={Boundary} />);
                const isReplaced = pages.length > 1;
                expect(isMapped("Old")()).toBe(!isReplaced);
                expect(isMapped("New")()).toBe(isReplaced);
            }
        });

        expect(criticals).toEqual([]);
        expect(stderr).not.toHaveBeenCalled();
    });

    it.each([
        { shown: "first", isSecond: false },
        { shown: "second", isSecond: true },
    ])("swaps with another page of its name, with the $shown shown at first", async ({ isSecond }) => {
        const view = (isSecond: boolean) => (
            <DayPages
                pages={[
                    { text: "First", isHidden: isSecond },
                    { text: "Second", isHidden: !isSecond },
                ]}
                Boundary={Boundary}
            />
        );

        const stderr = observeStderr();

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(view(isSecond));

            for (const isSwapped of [isSecond, !isSecond, isSecond]) {
                await rerender(view(isSwapped));
                expect(isMapped("First")()).toBe(!isSwapped);
                expect(isMapped("Second")()).toBe(isSwapped);
            }
        });

        expect(criticals).toEqual([]);
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe.each(BOUNDARIES)("a page of AdwNavigationView in $boundary", ({ Boundary }) => {
    it("gives its tag to a new page until it is revealed", async () => {
        const view = createRef<Adw.NavigationView>();

        const app = (isHidden: boolean) => (
            <AdwNavigationView ref={view}>
                {isHidden && <AdwNavigationPage key="new" tag="day" title="New" />}
                <Boundary key="old" isHidden={isHidden}>
                    <AdwNavigationPage tag="day" title="Old" />
                </Boundary>
            </AdwNavigationView>
        );

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(app(true));

            for (const isHidden of [false, true, false]) {
                await rerender(app(isHidden));
                expect(mounted(view).findPage("day")?.title).toBe(isHidden ? "New" : "Old");
            }
        });

        expect(criticals).toEqual([]);
    });
});

describe("nested boundaries", () => {
    it("keeps the content of a page hidden that a boundary inside it still hides", async () => {
        const view = (isPageHidden: boolean, isContentHidden: boolean) => (
            <GtkGrid>
                <Activity mode={isPageHidden ? "hidden" : "visible"}>
                    <GtkGridLayoutChild>
                        <Activity mode={isContentHidden ? "hidden" : "visible"}>
                            <GtkLabel label="In a cell" />
                        </Activity>
                    </GtkGridLayoutChild>
                </Activity>
            </GtkGrid>
        );

        const { rerender } = await render(view(true, true));
        await rerender(view(false, true));
        expect(isMapped("In a cell")()).toBe(false);
        await rerender(view(true, true));
        await rerender(view(true, false));
        expect(isMapped("In a cell")()).toBe(false);
        await rerender(view(false, false));
        expect(isMapped("In a cell")()).toBe(true);
    });

    it("keeps a menu item out of its menu that a boundary inside the menu still hides", async () => {
        const inner = createRef<Gio.Menu>();

        const view = (isMenuHidden: boolean, isItemHidden: boolean) => (
            <GtkMenuButton
                menuModel={
                    <GMenu ref={menu}>
                        <Activity mode={isMenuHidden ? "hidden" : "visible"}>
                            <GMenuItem
                                label="More"
                                submenu={
                                    <GMenu ref={inner}>
                                        <GMenuItem label="Rename" />
                                        <Activity mode={isItemHidden ? "hidden" : "visible"}>
                                            <GMenuItem label="Delete" />
                                        </Activity>
                                    </GMenu>
                                }
                            />
                        </Activity>
                    </GMenu>
                }
            />
        );

        const { rerender } = await render(view(true, true));
        expect(menuLabels(mounted(menu))).toEqual([]);
        await rerender(view(false, true));
        expect(menuLabels(mounted(menu))).toEqual(["More"]);
        expect(menuLabels(mounted(inner))).toEqual(["Rename"]);
        await rerender(view(false, false));
        expect(menuLabels(mounted(inner))).toEqual(["Rename", "Delete"]);
    });
});

describe("the selection of a container", () => {
    it.each(BOUNDARIES)("stays on a sidebar item that $boundary hides", async ({ Boundary }) => {
        const sidebar = createRef<Adw.Sidebar>();
        const onSelected = vi.fn();

        const view = (isHidden: boolean) => (
            <AdwSidebar ref={sidebar} defaultSelected={1} onNotifySelected={onSelected}>
                <AdwSidebarSection>
                    <AdwSidebarItem title="Inbox" />
                </AdwSidebarSection>
                <Boundary isHidden={isHidden}>
                    <AdwSidebarSection title="Projects">
                        <AdwSidebarItem title="Garden" />
                    </AdwSidebarSection>
                </Boundary>
            </AdwSidebar>
        );

        const { rerender } = await render(view(false));
        onSelected.mockClear();
        await rerender(view(true));
        await rerender(view(false));
        expect(mounted(sidebar).getSelectedItem()?.title).toBe("Garden");
        expect(onSelected).not.toHaveBeenCalled();
    });

    it("returns to the active toggle once it is revealed", async () => {
        const App = ({ isHidden }: { isHidden: boolean }) => {
            const [name, setName] = useState<string | null>("week");

            return (
                <AdwToggleGroup ref={toggles} activeName={name} onNotifyActiveName={setName}>
                    <AdwToggle name="day" label="Day" />
                    <Activity mode={isHidden ? "hidden" : "visible"}>
                        <AdwToggle name="week" label="Week" />
                    </Activity>
                    <AdwToggle name="month" label="Month" />
                </AdwToggleGroup>
            );
        };

        const { rerender } = await render(<App isHidden={false} />);
        const stderr = observeStderr();
        await rerender(<App isHidden />);
        expect(mounted(toggles).activeName).toBeNull();
        await rerender(<App isHidden={false} />);
        expect(mounted(toggles).activeName).toBe("week");
        expect(stderr).not.toHaveBeenCalled();
    });

    it("moves to the toggle the user picks while the active one is hidden", async () => {
        const App = ({ isHidden }: { isHidden: boolean }) => {
            const [name, setName] = useState<string | null>("week");

            return (
                <AdwToggleGroup ref={toggles} activeName={name} onNotifyActiveName={setName}>
                    <AdwToggle name="day" label="Day" />
                    <Activity mode={isHidden ? "hidden" : "visible"}>
                        <AdwToggle name="week" label="Week" />
                    </Activity>
                </AdwToggleGroup>
            );
        };

        const { rerender } = await render(<App isHidden />);
        await userEvent.click(screen.getByText("Day"));
        await rerender(<App isHidden={false} />);
        expect(mounted(toggles).activeName).toBe("day");
    });

    it("stays empty when a toggle that is not active is revealed or moves", async () => {
        const view = (isHidden: boolean, names: string[]) => (
            <AdwToggleGroup ref={toggles}>
                {names.map((name) => (
                    <Activity key={name} mode={isHidden && name === "week" ? "hidden" : "visible"}>
                        <AdwToggle name={name} label={name} />
                    </Activity>
                ))}
            </AdwToggleGroup>
        );

        const { rerender } = await render(view(false, ["day", "week", "month"]));
        mounted(toggles).setActiveName(null);
        await rerender(view(true, ["day", "week", "month"]));
        await rerender(view(false, ["day", "week", "month"]));
        expect(mounted(toggles).activeName).toBeNull();
        await rerender(view(false, ["month", "day", "week"]));
        expect(mounted(toggles).activeName).toBeNull();
    });
});

describe("content that changes while a boundary hides it", () => {
    it("follows the props and children rendered meanwhile", async () => {
        const view = (isHidden: boolean, labels: string[]) => (
            <GtkMenuButton
                menuModel={
                    <GMenu ref={menu}>
                        <GMenuItem label="Open" />
                        <Activity mode={isHidden ? "hidden" : "visible"}>
                            {labels.map((label) => (
                                <GMenuItem key={label} label={label} />
                            ))}
                        </Activity>
                        <GMenuItem label="Close" />
                    </GMenu>
                }
            />
        );

        const { rerender } = await render(view(false, ["Copy", "Paste"]));
        await rerender(view(true, ["Copy", "Paste"]));
        await rerender(view(true, ["Paste", "Cut", "Copy"]));
        expect(menuLabels(mounted(menu))).toEqual(["Open", "Close"]);
        await rerender(view(true, ["Paste", "Cut"]));
        await rerender(view(false, ["Paste", "Cut"]));
        expect(menuLabels(mounted(menu))).toEqual(["Open", "Paste", "Cut", "Close"]);
    });

    it("stays hidden when its boundary moves", async () => {
        const view = (order: string[], isHidden: boolean) => (
            <GtkMenuButton
                menuModel={
                    <GMenu ref={menu}>
                        {order.map((label) => (
                            <Activity key={label} mode={isHidden && label === "Copy" ? "hidden" : "visible"}>
                                <GMenuItem label={label} />
                            </Activity>
                        ))}
                    </GMenu>
                }
            />
        );

        const { rerender } = await render(view(["Open", "Copy", "Close"], true));
        await rerender(view(["Copy", "Close", "Open"], true));
        expect(menuLabels(mounted(menu))).toEqual(["Close", "Open"]);
        await rerender(view(["Close", "Copy", "Open"], true));
        await rerender(view(["Close", "Copy", "Open"], false));
        expect(menuLabels(mounted(menu))).toEqual(["Close", "Copy", "Open"]);
    });

    it("shows text as rendered when it is revealed", async () => {
        const view = (isHidden: boolean, count: number) => (
            <GtkLabel name="total">
                Total
                <Activity mode={isHidden ? "hidden" : "visible"}>{` (${String(count)} overdue)`}</Activity>
            </GtkLabel>
        );

        const { rerender } = await render(view(true, 3));
        await rerender(view(true, 4));
        expect(screen.getByName("total", { as: Gtk.Label }).label).toBe("Total");
        await rerender(view(false, 4));
        expect(screen.getByName("total", { as: Gtk.Label }).label).toBe("Total (4 overdue)");
    });

    it("is removed with its parent", async () => {
        const view = (hasPages: boolean) => (
            <GtkBox>
                {hasPages && (
                    <GtkStack>
                        <GtkStackPage name="day" title="Day">
                            <Activity mode="hidden">
                                <GtkMenuButton
                                    label="Day view"
                                    menuModel={
                                        <GMenu>
                                            <GMenuItem label="Open" />
                                        </GMenu>
                                    }
                                />
                            </Activity>
                        </GtkStackPage>
                    </GtkStack>
                )}
            </GtkBox>
        );

        const { rerender } = await render(view(true));

        const criticals = await collectCriticals(async () => {
            await rerender(view(false));
        });

        expect(criticals).toEqual([]);
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Day view", hidden: true })).toBeNull();
    });
});

describe("a sibling of hidden content", () => {
    it.each(BOUNDARIES)("goes in its place in a prop beside $boundary", async ({ Boundary }) => {
        const view = (isHidden: boolean, names: string[]) => (
            <GtkBox
                ref={box}
                controllers={
                    <>
                        {names.map((name) => (
                            <GtkEventControllerKey key={name} name={name} />
                        ))}
                        <Boundary isHidden={isHidden}>
                            <GtkEventControllerKey name="edit" />
                        </Boundary>
                        <GtkEventControllerKey name="view" />
                    </>
                }
            />
        );

        const { rerender } = await render(view(false, ["search"]));
        const shown = controllerNames(mounted(box));
        await rerender(view(true, ["search"]));
        const hidden = controllerNames(mounted(box));
        await rerender(view(true, []));
        await rerender(view(true, ["search"]));
        expect(controllerNames(mounted(box))).toEqual(hidden);
        await rerender(view(false, ["search"]));
        expect(controllerNames(mounted(box))).toEqual(shown);
    });

    it.each(
        BOUNDARIES.flatMap((boundary) => [
            { ...boundary, place: "before", isBefore: true },
            { ...boundary, place: "after", isBefore: false },
        ]),
    )("takes the name of a text tag hidden by $boundary $place it", async ({ Boundary, isBefore }) => {
        const view = (isHidden: boolean) => {
            const added = isHidden && <GtkTextTag key="added" name="match" />;

            return taggedView(
                <>
                    {!isBefore && added}
                    <Boundary isHidden={isHidden}>
                        <GtkTextTag name="match" />
                    </Boundary>
                    {isBefore && added}
                    <GtkTextTag name="error" />
                </>,
            );
        };

        const { rerender } = await render(view(false));
        const tag = mounted(tags).lookup("match");
        await rerender(view(true));
        expect(tagNames(mounted(tags))).toEqual(["match", "error"]);
        expect(mounted(tags).lookup("match")).not.toBe(tag);
        await rerender(view(false));
        expect(tagNames(mounted(tags))).toEqual(["match", "error"]);
        expect(mounted(tags).lookup("match")).toBe(tag);
    });

    it.each([
        { shown: "first", isSecond: false },
        { shown: "second", isSecond: true },
    ])("swaps two text tags of one name, with the $shown shown at first", async ({ isSecond }) => {
        const first = createRef<Gtk.TextTag>();
        const second = createRef<Gtk.TextTag>();

        const view = (isSecond: boolean) =>
            taggedView(
                <>
                    <ActivityBoundary isHidden={isSecond}>
                        <GtkTextTag ref={first} name="match" />
                    </ActivityBoundary>
                    <ActivityBoundary isHidden={!isSecond}>
                        <GtkTextTag ref={second} name="match" />
                    </ActivityBoundary>
                    <GtkTextTag name="error" />
                </>,
            );

        const { rerender } = await render(view(isSecond));

        for (const isSwapped of [isSecond, !isSecond, isSecond]) {
            await rerender(view(isSwapped));
            expect(tagNames(mounted(tags))).toEqual(["match", "error"]);
            expect(mounted(tags).lookup("match")).toBe(mounted(isSwapped ? second : first));
        }
    });

    it("takes the name of a hidden tag around text", async () => {
        const added = createRef<Gtk.TextTag>();

        const view = (isHidden: boolean) =>
            taggedView(
                isHidden && <GtkTextTag ref={added} name="match" />,
                <ActivityBoundary isHidden={isHidden}>
                    <GtkTextTag name="match">3 overdue</GtkTextTag>
                </ActivityBoundary>,
            );

        const { rerender } = await render(view(false));
        await rerender(view(true));
        expect(tagNames(mounted(tags))).toEqual(["match"]);
        expect(mounted(tags).lookup("match")).toBe(mounted(added));
        await rerender(view(false));
        expect(tagNames(mounted(tags))).toEqual(["match"]);
        expect(mounted(buffer).getStartIter().getTags()).toEqual([mounted(tags).lookup("match")]);
    });

    it("refuses to show a text tag whose name another tag has", async () => {
        const view = (isHidden: boolean) =>
            taggedView(
                <>
                    <GtkTextTag name="match" />
                    <ActivityBoundary isHidden={isHidden}>
                        <GtkTextTag name="match" />
                    </ActivityBoundary>
                </>,
            );

        const { rerender } = await render(view(true));
        const tag = mounted(tags).lookup("match");
        await expect(rerender(view(false))).rejects.toThrow();
        expect(tagNames(mounted(tags))).toEqual(["match"]);
        expect(mounted(tags).lookup("match")).toBe(tag);
    });
});

describe("a boundary around other content", () => {
    it("hides a portal whose content is not a widget", async () => {
        const Items = ({ isHidden }: { isHidden: boolean }) => {
            const [target, setTarget] = useState<Gio.Menu | null>(null);

            return (
                <GtkMenuButton
                    menuModel={
                        <GMenu
                            ref={(instance) => {
                                menu.current = instance;
                                setTarget(instance);
                            }}
                        >
                            <GMenuItem label="Open" />
                        </GMenu>
                    }
                >
                    <Activity mode={isHidden ? "hidden" : "visible"}>
                        {target !== null && createPortal(<GMenuItem label="Delete" />, target)}
                    </Activity>
                </GtkMenuButton>
            );
        };

        const { rerender } = await render(<Items isHidden={false} />);
        expect(menuLabels(mounted(menu))).toEqual(["Open", "Delete"]);
        await rerender(<Items isHidden />);
        expect(menuLabels(mounted(menu))).toEqual(["Open"]);
        await rerender(<Items isHidden={false} />);
        expect(menuLabels(mounted(menu))).toEqual(["Open", "Delete"]);
    });

    it.each([
        { name: "AdwBreakpointBin", isWindow: false },
        { name: "AdwWindow", isWindow: true },
    ])("applies a breakpoint of $name only while it is shown", async ({ isWindow }) => {
        const label = createRef<Gtk.Label>();

        const view = (isHidden: boolean, condition = "min-width: 1px") => {
            const content = <GtkLabel ref={label} label="Wide" />;

            const breakpoints = (
                <Activity mode={isHidden ? "hidden" : "visible"}>
                    <AdwBreakpoint
                        condition={Adw.BreakpointCondition.parse(condition)}
                        onApply={() => label.current?.setLabel("Narrow")}
                        onUnapply={() => label.current?.setLabel("Wide")}
                    />
                </Activity>
            );

            return isWindow ? (
                createPortal(
                    <AdwWindow defaultWidth={400} defaultHeight={400} breakpoints={breakpoints}>
                        {content}
                    </AdwWindow>,
                    rootElement,
                )
            ) : (
                <AdwBreakpointBin widthRequest={100} heightRequest={100} breakpoints={breakpoints}>
                    {content}
                </AdwBreakpointBin>
            );
        };

        const { rerender } = await render(view(false));
        await waitFor(() => expect(mounted(label).label).toBe("Narrow"));
        await rerender(view(true));
        await waitFor(() => expect(mounted(label).label).toBe("Wide"));
        await rerender(view(true, "min-width: 2px"));
        await rerender(view(false, "min-width: 2px"));
        await waitFor(() => expect(mounted(label).label).toBe("Narrow"));
    });

    it("lets the handler of a hidden breakpoint render at once", async () => {
        const label = createRef<Gtk.Label>();
        const shown: string[] = [];

        const Part = ({ isHidden }: { isHidden: boolean }) => {
            const [isNarrow, setIsNarrow] = useState(false);

            const change = (isApplied: boolean) => {
                flushSync(() => setIsNarrow(isApplied));
                shown.push(mounted(label).label);
            };

            return (
                <AdwBreakpointBin
                    widthRequest={100}
                    heightRequest={100}
                    breakpoints={
                        <Activity mode={isHidden ? "hidden" : "visible"}>
                            <AdwBreakpoint
                                condition={Adw.BreakpointCondition.parse("min-width: 1px")}
                                onApply={() => change(true)}
                                onUnapply={() => change(false)}
                            />
                        </Activity>
                    }
                >
                    <GtkLabel ref={label} label={isNarrow ? "Narrow" : "Wide"} />
                </AdwBreakpointBin>
            );
        };

        const { rerender } = await render(<Part isHidden={false} />);
        await waitFor(() => expect(shown).toEqual(["Narrow"]));
        await rerender(<Part isHidden />);
        await waitFor(() => expect(shown).toEqual(["Narrow", "Wide"]));
    });

    it("leaves the sections of a shortcuts dialog in place, which libadwaita cannot take out", async () => {
        const dialog = createRef<Adw.ShortcutsDialog>();

        const view = (isHidden: boolean) => (
            <GtkBox>
                <AdwShortcutsDialog ref={dialog}>
                    <Activity mode={isHidden ? "hidden" : "visible"}>
                        <AdwShortcutsSection title="Editing">
                            <AdwShortcutsItem title="Undo" accelerator="<Control>z" />
                        </AdwShortcutsSection>
                    </Activity>
                </AdwShortcutsDialog>
            </GtkBox>
        );

        const { rerender } = await render(view(false));
        const stderr = observeStderr();
        await rerender(view(true));
        await rerender(view(false));
        expect(await screen.findAllByText("Undo")).toHaveLength(1);
        expect(stderr).not.toHaveBeenCalled();
    });
});
