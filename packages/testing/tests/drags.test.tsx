import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwSidebar,
    AdwSidebarItem,
    AdwSidebarSection,
    AdwTabBar,
    AdwTabOverview,
    AdwTabPage,
    AdwTabView,
} from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkDragSource,
    GtkDrawingArea,
    GtkDropControllerMotion,
    GtkDropTarget,
    GtkDropTargetAsync,
    GtkEntry,
    GtkLabel,
    GtkNotebook,
    GtkNotebookPage,
} from "@gtkx/jsx/gtk";
import { createPortal } from "@gtkx/react";
import {
    cleanup,
    configure,
    getConfig,
    getController,
    type HeldDrag,
    render,
    screen,
    userEvent,
    waitFor,
    within,
} from "@gtkx/testing";
import { createRef, type ReactElement, type ReactNode, type Ref, useEffect, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

type TabbedPagesProps = { names: string[]; viewRef: Ref<Adw.TabView>; onCreateWindow?: () => Adw.TabView };
type FolderProps = { onDrop: (place: string, text: string | null) => void; isTarget?: boolean };

const { COPY, MOVE } = Gdk.DragAction;
const { VERTICAL } = Gtk.Orientation;
const { COLUMN_HEADER, TAB } = Gtk.AccessibleRole;

const pointerTargetAt = (widget: Gtk.Widget): Gtk.Widget => {
    let target = widget;

    for (let current: Gtk.Widget | null = widget; current !== null; current = current.getParent()) {
        target = current.getCanTarget() ? target : (current.getParent() ?? target);
    }

    return target;
};

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const getTab = (name: string): Gtk.Accessible => screen.getByRole(TAB, { name });

const stringDropTarget = (onDrop: (text: string | null) => void): ReactNode => (
    <GtkDropTarget
        types={[GObject.TYPE_STRING]}
        actions={COPY | MOVE}
        onDrop={(value: GObject.Value) => {
            onDrop(value.getString());

            return true;
        }}
    />
);

const TabbedPages = ({ names, viewRef, onCreateWindow }: TabbedPagesProps) => {
    const [view, setView] = useState<Adw.TabView | null>(null);

    return (
        <GtkBox orientation={VERTICAL}>
            <AdwTabBar view={view} autohide={false} />
            <AdwTabView
                onCreateWindow={onCreateWindow}
                ref={(instance) => {
                    setView(instance);

                    if (typeof viewRef === "object" && viewRef !== null) {
                        viewRef.current = instance;
                    }
                }}
            >
                {names.map((name) => (
                    <AdwTabPage key={name} title={name}>
                        <GtkLabel label={`page ${name}`} heightRequest={120} />
                    </AdwTabPage>
                ))}
            </AdwTabView>
        </GtkBox>
    );
};

const getTitles = (view: Adw.TabView | null): string[] =>
    view === null ? [] : Array.from({ length: view.getNPages() }, (_, index) => view.getNthPage(index).getTitle());

const getPageLabels = (notebook: Gtk.Notebook | null): (string | null)[] =>
    notebook === null
        ? []
        : Array.from({ length: notebook.getNPages() }, (_, index) => {
              const child = notebook.getNthPage(index);

              return child instanceof Gtk.Label ? child.getLabel() : null;
          });

const Folder = ({ onDrop, isTarget = true }: FolderProps) => {
    const [isOver, setIsOver] = useState(false);
    const [isOpen, setIsOpen] = useState(false);

    useEffect(() => {
        if (!isOver) {
            return undefined;
        }

        const timer = setTimeout(() => {
            setIsOpen(true);
        }, 100);

        return () => {
            clearTimeout(timer);
        };
    }, [isOver]);

    return (
        <GtkBox orientation={VERTICAL}>
            <GtkLabel
                label="Card"
                heightRequest={60}
                controllers={<GtkDragSource actions={MOVE} onPrepare={() => Gdk.ContentProvider.newForValue("card")} />}
            />
            <GtkLabel
                label={isOpen ? "Done, open" : "Done"}
                heightRequest={60}
                controllers={
                    <>
                        <GtkDropControllerMotion onEnter={() => setIsOver(true)} onLeave={() => setIsOver(false)} />
                        {isTarget &&
                            stringDropTarget((text) => {
                                onDrop("folder", text);
                            })}
                    </>
                }
            />
            {isOpen && (
                <GtkLabel
                    label="Row"
                    heightRequest={60}
                    controllers={stringDropTarget((text) => {
                        onDrop("row", text);
                    })}
                />
            )}
        </GtkBox>
    );
};

describe("drags that a widget begins itself", () => {
    it("moves a tab to another tab bar", async () => {
        const left = createRef<Adw.TabView>();
        const right = createRef<Adw.TabView>();

        await render(
            <GtkBox homogeneous>
                <TabbedPages names={["A", "B"]} viewRef={left} />
                <TabbedPages names={["C"]} viewRef={right} />
            </GtkBox>,
        );

        await userEvent.dragAndDrop(getTab("A"), getTab("C"));
        expect(getTitles(left.current)).toEqual(["B"]);
        expect(getTitles(right.current).toSorted()).toEqual(["A", "C"]);
    });

    it("reorders the tabs of a tab bar", async () => {
        const view = createRef<Adw.TabView>();
        await render(<TabbedPages names={["A", "B", "C"]} viewRef={view} />);
        await userEvent.dragAndDrop(getTab("A"), getTab("C"));

        await waitFor(() => {
            expect(getTitles(view.current)).toEqual(["B", "C", "A"]);
        });
    });

    it("moves a notebook's tab to another notebook, and reorders the tabs of one", async () => {
        const left = createRef<Gtk.Notebook>();
        const right = createRef<Gtk.Notebook>();

        const pages = (names: string[]): ReactNode =>
            names.map((name) => (
                <GtkNotebookPage key={name} tabLabel={name} reorderable detachable>
                    <GtkLabel label={name} heightRequest={120} />
                </GtkNotebookPage>
            ));

        await render(
            <GtkBox homogeneous spacing={60}>
                <GtkNotebook ref={left} groupName="documents">
                    {pages(["A", "B", "C"])}
                </GtkNotebook>
                <GtkNotebook ref={right} groupName="documents">
                    {pages(["D"])}
                </GtkNotebook>
            </GtkBox>,
        );

        await userEvent.dragAndDrop(getTab("A"), getTab("C"));
        expect(getPageLabels(left.current)).toEqual(["B", "C", "A"]);
        await userEvent.dragAndDrop(getTab("B"), getTab("D"));
        expect(getPageLabels(left.current)).toEqual(["C", "A"]);
        expect(getPageLabels(right.current).toSorted()).toEqual(["B", "D"]);
    });

    it("moves a notebook's tab to another notebook of a window that grew after it opened", async () => {
        const left = createRef<Gtk.Notebook>();
        const right = createRef<Gtk.Notebook>();

        const view = (height: number): ReactElement => (
            <GtkBox homogeneous spacing={60}>
                <GtkNotebook ref={left} groupName="documents">
                    {["A", "B"].map((name) => (
                        <GtkNotebookPage key={name} tabLabel={name} detachable>
                            <GtkLabel label={name} heightRequest={height} />
                        </GtkNotebookPage>
                    ))}
                </GtkNotebook>
                <GtkNotebook ref={right} groupName="documents">
                    <GtkNotebookPage tabLabel="C">
                        <GtkLabel label="C" />
                    </GtkNotebookPage>
                </GtkNotebook>
            </GtkBox>
        );

        const { rerender } = await render(view(120));
        await rerender(view(700));
        await userEvent.dragAndDrop(getTab("A"), getTab("C"));
        expect(getPageLabels(left.current)).toEqual(["B"]);
        expect(getPageLabels(right.current).toSorted()).toEqual(["A", "C"]);
    });

    it("moves a notebook's tab to another notebook, even once the timeout is over", async () => {
        const left = createRef<Gtk.Notebook>();
        const right = createRef<Gtk.Notebook>();

        await render(
            <GtkBox homogeneous spacing={60}>
                <GtkNotebook ref={left} groupName="documents">
                    <GtkNotebookPage tabLabel="A" detachable>
                        <GtkLabel label="A" />
                    </GtkNotebookPage>
                </GtkNotebook>
                <GtkNotebook ref={right} groupName="documents">
                    <GtkNotebookPage tabLabel="B">
                        <GtkLabel label="B" />
                    </GtkNotebookPage>
                </GtkNotebook>
            </GtkBox>,
        );

        const { asyncUtilTimeout } = getConfig();

        const restoreTimeout = (): void => {
            configure({ asyncUtilTimeout });
        };

        onTestFinished(restoreTimeout);
        configure({ asyncUtilTimeout: 0 });
        await userEvent.dragAndDrop(getTab("A"), getTab("B"), undefined, { whileOver: restoreTimeout });
        expect(getPageLabels(left.current)).toEqual([]);
        expect(getPageLabels(right.current).toSorted()).toEqual(["A", "B"]);
    });

    it("drags a tab whose tab bar is in a widget with a drag source of its own", async () => {
        const view = createRef<Adw.TabView>();
        const onDragBegin = vi.fn();

        await render(
            <GtkBox
                controllers={
                    <GtkDragSource content={Gdk.ContentProvider.newForValue("pane")} onDragBegin={onDragBegin} />
                }
            >
                <TabbedPages names={["A", "B"]} viewRef={view} />
            </GtkBox>,
        );

        await userEvent.dragAndDrop(getTab("A"), getTab("B"));

        await waitFor(() => {
            expect(getTitles(view.current)).toEqual(["B", "A"]);
        });

        expect(onDragBegin).not.toHaveBeenCalled();
    });

    it("detaches a tab dropped outside its tab view into another window", async () => {
        const view = createRef<Adw.TabView>();
        const detached = new Adw.TabView();

        await render(
            <GtkBox orientation={VERTICAL}>
                <TabbedPages names={["A", "B"]} viewRef={view} onCreateWindow={() => detached} />
                <GtkLabel label="Status" />
            </GtkBox>,
        );

        await userEvent.dragAndDrop(getTab("A"), screen.getByText("Status"));
        expect(getTitles(view.current)).toEqual(["B"]);
        expect(getTitles(detached)).toEqual(["A"]);
    });

    it("detaches a notebook's tab dropped outside the notebook into another window", async () => {
        const notebook = createRef<Gtk.Notebook>();
        const detached = new Gtk.Notebook();

        await render(
            <GtkBox orientation={VERTICAL}>
                <GtkNotebook ref={notebook} onCreateWindow={() => detached}>
                    {["A", "B"].map((name) => (
                        <GtkNotebookPage key={name} tabLabel={name} detachable>
                            <GtkLabel label={name} heightRequest={120} />
                        </GtkNotebookPage>
                    ))}
                </GtkNotebook>
                <GtkLabel label="Status" />
            </GtkBox>,
        );

        await userEvent.dragAndDrop(getTab("A"), screen.getByText("Status"));
        expect(getPageLabels(notebook.current)).toEqual(["B"]);
        expect(getPageLabels(detached)).toEqual(["A"]);
    });

    it("drags the selected text of an entry", async () => {
        const onDrop = vi.fn();

        await render(
            <GtkBox orientation={VERTICAL}>
                <GtkEntry accessibleLabel="Draft" text="agenda" xalign={0.5} />
                <GtkLabel label="Notes" controllers={stringDropTarget(onDrop)} />
            </GtkBox>,
        );

        const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Draft", as: Gtk.Entry });
        entry.selectRegion(0, -1);
        await userEvent.dragAndDrop(entry, screen.getByText("Notes"));
        expect(onDrop.mock.calls).toEqual([["agenda"]]);
    });

    it("rejects without a click when the widget begins no drag", async () => {
        const onClicked = vi.fn();
        const onDrop = vi.fn();

        await render(
            <GtkBox orientation={VERTICAL}>
                <GtkButton label="Send" onClicked={onClicked} />
                <GtkLabel label="Outbox" controllers={stringDropTarget(onDrop)} />
            </GtkBox>,
        );

        await expect(userEvent.dragAndDrop(screen.getByText("Send"), screen.getByText("Outbox"))).rejects.toThrow();
        expect(onClicked).not.toHaveBeenCalled();
        expect(onDrop).not.toHaveBeenCalled();
    });

    it("rejects a tab that its notebook does not reorder", async () => {
        const notebook = createRef<Gtk.Notebook>();

        await render(
            <GtkNotebook ref={notebook}>
                <GtkNotebookPage tabLabel="A">
                    <GtkLabel label="A" />
                </GtkNotebookPage>
                <GtkNotebookPage tabLabel="B">
                    <GtkLabel label="B" />
                </GtkNotebookPage>
            </GtkNotebook>,
        );

        await expect(userEvent.dragAndDrop(getTab("A"), getTab("B"))).rejects.toThrow();
        expect(getPageLabels(notebook.current)).toEqual(["A", "B"]);
    });

    it("drops a thumbnail of the tab overview in another place", async () => {
        const view = createRef<Adw.TabView>();

        const Overview = () => {
            const [tabView, setTabView] = useState<Adw.TabView | null>(null);

            return (
                <AdwTabOverview view={tabView} open>
                    <AdwTabView
                        ref={(instance) => {
                            setTabView(instance);
                            view.current = instance;
                        }}
                    >
                        {["A", "B", "C"].map((name) => (
                            <AdwTabPage key={name} title={name}>
                                <GtkLabel label={`page ${name}`} />
                            </AdwTabPage>
                        ))}
                    </AdwTabView>
                </AdwTabOverview>
            );
        };

        await render(<Overview />);
        const getThumbnail = (name: string): Gtk.Widget => pointerTargetAt(screen.getByText(name));
        await screen.findByText("C");
        await userEvent.dragAndDrop(getThumbnail("A"), getThumbnail("B"));

        await waitFor(() => {
            expect(getTitles(view.current)).toEqual(["B", "A", "C"]);
        });
    });
});

describe("drags of column titles", () => {
    const COLUMNS = ["Name", "Size", "Date"];
    const getTitle = (name: string): Gtk.Accessible => screen.getByRole(COLUMN_HEADER, { name });

    const renderColumns = async (isReorderable = true) => {
        const view = createRef<Gtk.ColumnView>();

        await render(
            <GtkColumnView ref={view} reorderable={isReorderable} widthRequest={600}>
                {COLUMNS.map((title) => (
                    <GtkColumnViewColumn key={title} title={title} fixedWidth={150} resizable />
                ))}
            </GtkColumnView>,
        );

        const getColumns = (): Gtk.ColumnViewColumn[] => {
            const columns = view.current?.getColumns();

            return COLUMNS.map((_, index) => columns?.getItem(index)).filter(
                (column) => column instanceof Gtk.ColumnViewColumn,
            );
        };

        return { getOrder: () => getColumns().map((column) => column.getTitle()), getColumns };
    };

    const watchClaims = (title: Gtk.Accessible): (() => boolean) => {
        const states: Gtk.EventSequenceState[] = [];

        getController(title, Gtk.GestureClick).connect("sequence-state-changed", (_sequence, state) => {
            states.push(state);
        });

        return () => states.includes(Gtk.EventSequenceState.CLAIMED);
    };

    it("reorders the columns by dragging a title onto another one, where GTK does", async () => {
        const { getOrder } = await renderColumns();
        const isClaimed = watchClaims(getTitle("Name"));
        await userEvent.dragAndDrop(getTitle("Name"), getTitle("Date"));
        expect(getOrder()).toEqual(isClaimed() ? COLUMNS : ["Size", "Date", "Name"]);
    });

    it("reorders the columns by dragging a title by an offset, where GTK does", async () => {
        const { getOrder } = await renderColumns();
        const isClaimed = watchClaims(getTitle("Date"));
        await userEvent.drag(getTitle("Date"), -300, 0);
        expect(getOrder()).toEqual(isClaimed() ? COLUMNS : ["Date", "Name", "Size"]);
    });

    it("resizes a column by dragging the edge of its title", async () => {
        const { getColumns, getOrder } = await renderColumns();
        const title = getTitle("Name");
        const width = title instanceof Gtk.Widget ? title.getWidth() : 0;
        await userEvent.drag(title, 40, 0, { startX: width + 5, startY: 5 });
        expect(getColumns()[0]?.getFixedWidth()).toBe(190);
        expect(getOrder()).toEqual(COLUMNS);
    });

    it("rejects a title of a column view that is not reorderable", async () => {
        const { getOrder } = await renderColumns(false);
        await expect(userEvent.dragAndDrop(getTitle("Name"), getTitle("Date"))).rejects.toThrow();
        expect(getOrder()).toEqual(COLUMNS);
    });
});

describe("drops by MIME type", () => {
    const link = Gdk.ContentProvider.newForBytes("text/uri-list", encode("https://example.org/\r\n"));

    it("drops a link as a web browser does", async () => {
        const offered: (string[] | null)[] = [];

        const onDrop = vi.fn((drop: Gdk.Drop) => {
            offered.push(drop.getFormats().getMimeTypes());
            drop.finish(COPY);

            return true;
        });

        await render(
            <GtkLabel
                label="Bookmarks"
                controllers={
                    <GtkDropTargetAsync
                        formats={Gdk.ContentFormats.new(["text/uri-list"])}
                        actions={COPY}
                        onDrop={onDrop}
                    />
                }
            />,
        );

        await userEvent.drop(screen.getByText("Bookmarks"), link);
        expect(onDrop).toHaveBeenCalledOnce();
        expect(offered).toEqual([["text/uri-list"]]);
    });

    it("gives a drop target the value GDK reads from the content", async () => {
        const dropped: (string | null)[] = [];

        await render(
            <GtkLabel
                label="Bookmarks"
                controllers={
                    <GtkDropTarget
                        types={[Gio.File]}
                        actions={COPY}
                        onDrop={(value: GObject.Value) => {
                            const file = value.getObject();
                            dropped.push(file instanceof Gio.File ? file.getUri() : null);

                            return true;
                        }}
                    />
                }
            />,
        );

        await userEvent.drop(screen.getByText("Bookmarks"), link);
        expect(dropped).toEqual(["https://example.org/"]);
    });

    it("offers the provider from a drag source without content of its own", async () => {
        const onDrop = vi.fn((drop: Gdk.Drop) => {
            drop.finish(COPY);

            return true;
        });

        await render(
            <GtkBox orientation={VERTICAL}>
                <GtkLabel label="Link" controllers={<GtkDragSource />} />
                <GtkLabel
                    label="Bookmarks"
                    controllers={
                        <GtkDropTargetAsync
                            formats={Gdk.ContentFormats.new(["text/uri-list"])}
                            actions={COPY}
                            onDrop={onDrop}
                        />
                    }
                />
            </GtkBox>,
        );

        await userEvent.dragAndDrop(screen.getByText("Link"), screen.getByText("Bookmarks"), link);
        expect(onDrop).toHaveBeenCalledOnce();
    });
});

describe("drags from a point of the source", () => {
    const Drawing = ({ onDrop }: { onDrop: (text: string | null) => void }) => (
        <GtkBox>
            <GtkDrawingArea
                accessibleRole={Gtk.AccessibleRole.IMG}
                accessibleLabel="Drawing"
                contentWidth={300}
                contentHeight={200}
                controllers={
                    <GtkDragSource
                        onPrepare={(x, y) => (x < 50 && y < 50 ? Gdk.ContentProvider.newForValue("square") : null)}
                    />
                }
            />
            <GtkLabel label="Trash" controllers={stringDropTarget(onDrop)} />
        </GtkBox>
    );

    it("drags what the widget draws at the point", async () => {
        const onDrop = vi.fn();
        await render(<Drawing onDrop={onDrop} />);

        await userEvent.dragAndDrop(screen.getByLabelText("Drawing"), screen.getByText("Trash"), undefined, {
            startX: 25,
            startY: 25,
        });

        expect(onDrop.mock.calls).toEqual([["square"]]);
    });

    it("rejects a start point outside the source", async () => {
        const onDrop = vi.fn();
        await render(<Drawing onDrop={onDrop} />);

        await expect(
            userEvent.dragAndDrop(screen.getByLabelText("Drawing"), screen.getByText("Trash"), undefined, {
                startX: -5,
            }),
        ).rejects.toThrow();

        expect(onDrop).not.toHaveBeenCalled();
    });
});

describe("drags held over a widget", () => {
    it("gives whileOver the icon the app renders into", async () => {
        const Cards = () => {
            const [icon, setIcon] = useState<Gtk.Widget | null>(null);

            return (
                <GtkBox>
                    <GtkLabel
                        label="Card"
                        controllers={
                            <GtkDragSource
                                content={Gdk.ContentProvider.newForValue("card")}
                                onDragBegin={(drag) => {
                                    setIcon(Gtk.DragIcon.getForDrag(drag));
                                }}
                                onDragEnd={() => {
                                    setIcon(null);
                                }}
                            />
                        }
                    />
                    <GtkLabel label="Done" controllers={stringDropTarget(() => undefined)} />
                    {icon && createPortal(<GtkLabel label="2 cards" />, icon)}
                </GtkBox>
            );
        };

        await render(<Cards />);

        await userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Done"), undefined, {
            whileOver: async ({ icon }) => {
                expect(await within(icon).findByText("2 cards")).toBeVisible();
            },
        });
    });

    it("has no icon to give while GTK reorders without a drag", async () => {
        await render(<TabbedPages names={["A", "B"]} viewRef={createRef()} />);

        await userEvent.dragAndDrop(getTab("A"), getTab("B"), undefined, {
            whileOver: (drag) => {
                expect(() => drag.icon).toThrow();
            },
        });
    });

    it("runs whileOver while the drag rests on the target, before the drop", async () => {
        const events: string[] = [];

        await render(
            <Folder
                onDrop={(place, text) => {
                    events.push(`${place} takes ${text ?? ""}`);
                }}
            />,
        );

        await userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Done"), undefined, {
            whileOver: async () => {
                await screen.findByText("Done, open");
                events.push("open");
            },
        });

        expect(events).toEqual(["open", "folder takes card"]);
    });

    it("drops on a widget that appears under the drag", async () => {
        const onDrop = vi.fn();
        await render(<Folder onDrop={onDrop} isTarget={false} />);

        await userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Done"), undefined, {
            whileOver: async (drag) => {
                await drag.moveTo(await screen.findByText("Row"), { x: 5, y: 5 });
            },
        });

        expect(onDrop.mock.calls).toEqual([["row", "card"]]);
    });

    it("drops on the widget that takes the place of the target", async () => {
        const onDrop = vi.fn();

        const Replaced = () => {
            const [isOpen, setIsOpen] = useState(false);
            const label = isOpen ? "Open" : "Closed";

            return (
                <GtkBox orientation={VERTICAL}>
                    <GtkLabel
                        label="Card"
                        heightRequest={60}
                        controllers={<GtkDragSource content={Gdk.ContentProvider.newForValue("card")} />}
                    />
                    <GtkLabel
                        key={label}
                        label={label}
                        heightRequest={60}
                        controllers={
                            <>
                                <GtkDropControllerMotion onEnter={() => setIsOpen(true)} />
                                {isOpen && stringDropTarget(onDrop)}
                            </>
                        }
                    />
                </GtkBox>
            );
        };

        await render(<Replaced />);

        await userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Closed"), undefined, {
            whileOver: () => screen.findByText("Open"),
        });

        expect(onDrop.mock.calls).toEqual([["card"]]);
    });

    it("holds a drop from another app too", async () => {
        const onDrop = vi.fn();
        await render(<Folder onDrop={onDrop} />);

        await userEvent.drop(screen.getByText("Done"), "mail", {
            whileOver: async (drag) => {
                await drag.moveTo(await screen.findByText("Row"));
            },
        });

        expect(onDrop.mock.calls).toEqual([["row", "mail"]]);
    });

    it("drops on the page of a tab that opens under the drag", async () => {
        const onDrop = vi.fn();

        const SpringLoaded = () => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <GtkBox orientation={VERTICAL}>
                    <AdwTabBar view={view} autohide={false} />
                    <AdwTabView ref={setView}>
                        <AdwTabPage title="Inbox">
                            <GtkLabel
                                label="Message"
                                heightRequest={120}
                                controllers={<GtkDragSource content={Gdk.ContentProvider.newForValue("message")} />}
                            />
                        </AdwTabPage>
                        <AdwTabPage title="Archive">
                            <GtkLabel label="Archived" heightRequest={120} controllers={stringDropTarget(onDrop)} />
                        </AdwTabPage>
                    </AdwTabView>
                </GtkBox>
            );
        };

        await render(<SpringLoaded />);

        await userEvent.dragAndDrop(screen.getByText("Message"), getTab("Archive"), undefined, {
            whileOver: async (drag) => {
                await drag.moveTo(await screen.findByText("Archived"));
            },
        });

        expect(onDrop.mock.calls).toEqual([["message"]]);
    });

    it("drops on the page that a sidebar item opens under the drag", async () => {
        const onDrop = vi.fn();

        const Places = () => {
            const [selected, setSelected] = useState(0);

            return (
                <GtkBox>
                    <AdwSidebar selected={selected} onActivated={setSelected}>
                        <AdwSidebarSection>
                            <AdwSidebarItem title="Files" />
                            <AdwSidebarItem title="Music" />
                        </AdwSidebarSection>
                    </AdwSidebar>
                    {selected === 1 ? (
                        <GtkLabel label="Albums" controllers={stringDropTarget(onDrop)} />
                    ) : (
                        <GtkLabel
                            label="Song"
                            controllers={<GtkDragSource content={Gdk.ContentProvider.newForValue("song")} />}
                        />
                    )}
                </GtkBox>
            );
        };

        await render(<Places />);

        await userEvent.dragAndDrop(screen.getByText("Song"), screen.getByText("Music"), undefined, {
            whileOver: async (drag) => {
                await drag.moveTo(await screen.findByText("Albums"));
            },
        });

        expect(onDrop.mock.calls).toEqual([["song"]]);
    });

    it("drags a tab out of its tab bar from where it was held", async () => {
        const left = createRef<Adw.TabView>();
        const right = createRef<Adw.TabView>();

        await render(
            <GtkBox homogeneous>
                <TabbedPages names={["A", "B"]} viewRef={left} />
                <TabbedPages names={["C"]} viewRef={right} />
            </GtkBox>,
        );

        await userEvent.dragAndDrop(getTab("A"), getTab("B"), undefined, {
            whileOver: async (drag) => {
                await drag.moveTo(getTab("C"));
            },
        });

        expect(getTitles(left.current)).toEqual(["B"]);
        expect(getTitles(right.current).toSorted()).toEqual(["A", "C"]);
    });

    it("ends the drag without a drop when whileOver rejects", async () => {
        const onDrop = vi.fn();
        const failure = new Error("Nothing opened");
        await render(<Folder onDrop={onDrop} />);

        const dragged = userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Done"), undefined, {
            whileOver: async () => {
                await screen.findByText("Done, open");
                throw failure;
            },
        });

        await expect(dragged).rejects.toBe(failure);
        await userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Done, open"));
        expect(onDrop.mock.calls).toEqual([["folder", "card"]]);
    });

    it("ends a drag that is still held when the test ends", async () => {
        const onDrop = vi.fn();
        await render(<Folder onDrop={onDrop} />);
        const held = Promise.withResolvers<HeldDrag>();

        const dragged = userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Done"), undefined, {
            whileOver: (drag) => {
                held.resolve(drag);

                return new Promise(() => undefined);
            },
        });

        const outcome = dragged.then(
            () => "dropped",
            () => "ended",
        );

        await held.promise;
        await cleanup();
        expect(await outcome).toBe("ended");
        expect(onDrop).not.toHaveBeenCalled();
        await render(<Folder onDrop={onDrop} />);
        await userEvent.dragAndDrop(screen.getByText("Card"), screen.getByText("Done"));
        expect(onDrop.mock.calls).toEqual([["folder", "card"]]);
    });
});
