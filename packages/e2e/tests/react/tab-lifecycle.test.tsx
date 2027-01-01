import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwTabBar, AdwTabOverview, AdwTabPage, AdwTabView, AdwToolbarView } from "@gtkx/jsx/adw";
import { GtkApplication, GtkApplicationWindow, GtkBox, GtkEntry } from "@gtkx/jsx/gtk";
import { createPortal, createRoot, rootElement, useSignal } from "@gtkx/react";
import { getObjectProperty, isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";
import { createAppIdFactory } from "../helpers/unique-name.js";

type ThumbnailPick = (picture: Gtk.Picture, page: Adw.TabPage) => object | null;

const uniqueAppId = createAppIdFactory("org.gtkx.tablifecycletest");

const pageTitles = (view: Adw.TabView | null): string[] =>
    Array.from({ length: view?.getNPages() ?? 0 }, (_, index) => view?.getNthPage(index).getTitle() ?? "");

const requestClose = async (view: Adw.TabView | null, title: string): Promise<void> => {
    await act(() => {
        const page = Array.from({ length: view?.getNPages() ?? 0 }, (_, index) => view?.getNthPage(index)).find(
            (candidate) => candidate?.getTitle() === title,
        );

        if (view && page) {
            view.closePage(page);
        }
    });
};

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const collectUntilReleased = async (reference: WeakRef<object>): Promise<void> => {
    if (globalThis.gc === undefined) {
        throw new Error("Tab lifecycle tests require --expose-gc");
    }

    for (let round = 0; round < 30 && reference.deref() !== undefined; round++) {
        await settle();
        globalThis.gc();
        await settle();
    }

    await settle();
};

const holdFromThumbnails = (pick: ThumbnailPick): { held: (object | null)[]; pages: NativeHandle[] } => {
    const held: (object | null)[] = [];

    const pages = screen.getAllByRole(Gtk.AccessibleRole.IMG, { hidden: true }).flatMap((picture) => {
        const thumbnail = picture.getAncestor(GObject.typeFromName("AdwTabThumbnail"));
        const page = thumbnail === null ? null : getObjectProperty(thumbnail, "page");

        if (!(picture instanceof Gtk.Picture) || !(page instanceof Adw.TabPage)) {
            return [];
        }

        if (page.getTitle() === "Kept") {
            held.push(pick(picture, page));
        }

        return [finalizationWitness(page)];
    });

    return { held, pages };
};

const TitledPages = ({ titles }: { titles: string[] }) =>
    titles.map((title) => (
        <AdwTabPage key={title} title={title}>
            <GtkEntry text={title} />
        </AdwTabPage>
    ));

describe("native tab lifecycle", () => {
    it("returns a native page created in the overview create-tab handler and renders into it", async () => {
        const view = createRef<Adw.TabView>();
        const returned = { page: null as Adw.TabPage | null };

        const App = () => {
            const [hosts, setHosts] = useState<Adw.Bin[]>([]);
            const [viewInstance, setViewInstance] = useState<Adw.TabView | null>(null);

            return (
                <GtkBox>
                    <AdwTabOverview
                        view={viewInstance ?? undefined}
                        open={viewInstance !== null}
                        enableNewTab
                        onCreateTab={() => {
                            if (viewInstance === null) {
                                return undefined;
                            }

                            const host = new Adw.Bin();
                            const page = viewInstance.append(host);
                            page.setTitle("Created");
                            setHosts((current) => [...current, host]);
                            returned.page = page;

                            return page;
                        }}
                    >
                        <AdwTabView
                            ref={(instance) => {
                                view.current = instance;
                                setViewInstance(instance);
                            }}
                        >
                            <AdwTabPage title="Existing">
                                <GtkEntry text="Existing" />
                            </AdwTabPage>
                        </AdwTabView>
                    </AdwTabOverview>
                    {hosts.map((host, index) => createPortal(<GtkEntry text="New tab" />, host, String(index)))}
                </GtkBox>
            );
        };

        await render(<App />);
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "New Tab" }));
        expect(returned.page).not.toBeNull();
        expect(returned.page).toBe(view.current?.getNthPage(1));
        const host = view.current?.getNthPage(1).getChild();
        expect(host instanceof Adw.Bin ? host.getChild() : null).toHaveObjectProperty("text", "New tab");
    });

    it("closes the window of a tab overview without rendering its pages afterwards", async () => {
        const applicationId = uniqueAppId();

        const Documents = () => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <GtkApplication applicationId={applicationId} flags={Gio.ApplicationFlags.NON_UNIQUE}>
                    <GtkApplicationWindow title="Documents">
                        <AdwTabOverview view={view}>
                            <AdwToolbarView top={<AdwTabBar view={view} />}>
                                <AdwTabView ref={setView}>
                                    <TitledPages titles={["Notes", "Ideas"]} />
                                </AdwTabView>
                            </AdwToolbarView>
                        </AdwTabOverview>
                    </GtkApplicationWindow>
                </GtkApplication>
            );
        };

        const criticals = await collectCriticals(async () => {
            const { unmount } = await render(<Documents />, { container: rootElement });
            await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Notes" });
            await unmount();
        });

        expect(criticals).toEqual([]);
    });

    it("removes a page from its actual view after a native transfer", async () => {
        const source = createRef<Adw.TabView>();
        const target = createRef<Adw.TabView>();
        const page = createRef<Adw.TabPage>();

        const App = ({ visible }: { visible: boolean }) => (
            <GtkBox>
                <AdwTabView ref={source}>
                    {visible && (
                        <AdwTabPage ref={page} title="Transferred">
                            <GtkEntry text="Persisted text" />
                        </AdwTabPage>
                    )}
                </AdwTabView>
                <AdwTabView ref={target} />
            </GtkBox>
        );

        const { rerender } = await render(<App visible />);

        await act(() => {
            if (source.current && target.current && page.current) {
                source.current.transferPage(page.current, target.current, 0);
            }
        });

        expect(target.current?.getNPages()).toBe(1);
        await userEvent.clear(screen.getByDisplayValue("Persisted text"));
        await userEvent.type(screen.getByDisplayValue(""), "Edited text");
        expect(screen.getByDisplayValue("Edited text")).toBeRooted();
        await rerender(<App visible={false} />);
        expect(target.current?.getNPages()).toBe(0);
    });

    it("preserves an independently rendered tab when its source view unmounts", async () => {
        const source = createRef<Adw.TabView>();
        const target = createRef<Adw.TabView>();
        const page = createRef<Adw.TabPage>();

        const App = ({ showSource }: { showSource: boolean }) => (
            <GtkBox>
                {showSource && <AdwTabView ref={source} />}
                <AdwTabView ref={target} />
            </GtkBox>
        );

        const Tab = () => {
            const [text, setText] = useState("Original");

            return (
                <AdwTabPage ref={page} title={text}>
                    <GtkEntry text={text} onChanged={(entry) => setText(entry.getText())} />
                </AdwTabPage>
            );
        };

        const { rerender } = await render(<App showSource />);
        const view = source.current;

        if (view === null) {
            throw new Error("Expected a source view");
        }

        const root = createRoot(view);
        await act(() => root.render(<Tab />));
        const original = page.current;
        const entry = screen.getByDisplayValue("Original");
        await userEvent.clear(entry);
        await userEvent.type(entry, "Edited");

        await act(() => {
            if (page.current && target.current) {
                view.transferPage(page.current, target.current, 0);
            }
        });

        await rerender(<App showSource={false} />);
        expect(page.current).toBe(original);
        expect(target.current?.getNthPage(0)).toBe(original);
        expect(screen.getByDisplayValue("Edited")).toBe(entry);
        await userEvent.clear(entry);
        await userEvent.type(entry, "Again");
        expect(page.current?.getTitle()).toBe("Again");
        await act(() => root.unmount());
        expect(target.current?.getNPages()).toBe(0);
    });

    it("removes a pinned tab when its JSX is removed", async () => {
        const view = createRef<Adw.TabView>();
        const page = createRef<Adw.TabPage>();

        const App = ({ visible }: { visible: boolean }) => (
            <AdwTabView ref={view}>
                {visible && (
                    <AdwTabPage ref={page} title="Pinned">
                        <GtkEntry text="Pinned content" />
                    </AdwTabPage>
                )}
            </AdwTabView>
        );

        const { rerender } = await render(<App visible />);

        await act(() => {
            if (view.current && page.current) {
                view.current.setPagePinned(page.current, true);
            }
        });

        await rerender(<App visible={false} />);
        expect(view.current?.getNPages()).toBe(0);
    });

    it("keeps a page selected while its content element is replaced", async () => {
        const view = createRef<Adw.TabView>();

        const App = ({ isEmpty }: { isEmpty: boolean }) => (
            <AdwTabView ref={view}>
                <AdwTabPage title="First">
                    <GtkEntry text="First" />
                </AdwTabPage>
                <AdwTabPage title="Second">{isEmpty ? <GtkBox /> : <GtkEntry text="Second" />}</AdwTabPage>
                <AdwTabPage title="Third">
                    <GtkEntry text="Third" />
                </AdwTabPage>
            </AdwTabView>
        );

        const { rerender } = await render(<App isEmpty={false} />);

        await act(() => {
            const second = view.current?.getNthPage(1);

            if (second) {
                view.current?.setSelectedPage(second);
            }
        });

        await rerender(<App isEmpty />);
        expect(view.current?.getSelectedPage()?.getTitle()).toBe("Second");
        expect(view.current?.getNthPage(1).getChild()).toBeInstanceOf(Gtk.Box);
        await rerender(<App isEmpty={false} />);
        expect(view.current?.getSelectedPage()?.getTitle()).toBe("Second");
    });

    it("selects the parent of an independently rendered duplicate after closing it", async () => {
        const view = createRef<Adw.TabView>();
        const parent = createRef<Adw.TabPage>();
        const duplicate = createRef<Adw.TabPage>();

        await render(
            <AdwTabView ref={view}>
                <AdwTabPage ref={parent} title="Parent">
                    <GtkEntry text="Original" />
                </AdwTabPage>
                <AdwTabPage title="Unrelated">
                    <GtkEntry text="Unrelated" />
                </AdwTabPage>
            </AdwTabView>,
        );

        const nativeView = view.current;
        const parentPage = parent.current;

        if (nativeView === null || parentPage === null) {
            throw new Error("Expected an existing tab view and parent page");
        }

        const root = createRoot(nativeView);

        await act(() =>
            root.render(
                <AdwTabPage ref={duplicate} parent={parentPage} title="Duplicate">
                    <GtkEntry text="Copy" />
                </AdwTabPage>,
            ),
        );

        expect(nativeView.getNthPage(1)).toBe(duplicate.current);

        await act(() => {
            if (duplicate.current) {
                nativeView.setSelectedPage(duplicate.current);
            }
        });

        await act(() => root.unmount());
        expect(nativeView.getSelectedPage()).toBe(parentPage);
        expect(nativeView.getNPages()).toBe(2);
    });

    it("returns a view created in the create-window handler and renders a page into it", async () => {
        const source = createRef<Adw.TabView>();

        const App = () => {
            const [targets, setTargets] = useState<Adw.TabView[]>([]);

            return (
                <GtkBox>
                    <AdwTabView
                        ref={source}
                        onCreateWindow={() => {
                            const target = new Adw.TabView();
                            setTargets((current) => [...current, target]);

                            return target;
                        }}
                    />
                    {targets.map((target, index) =>
                        createPortal(
                            <AdwTabPage title="New window">
                                <GtkEntry text="New window" />
                            </AdwTabPage>,
                            target,
                            String(index),
                        ),
                    )}
                </GtkBox>
            );
        };

        await render(<App />);
        const returned = { view: null as Adw.TabView | null };

        await act(() => {
            returned.view = source.current?.emit("create-window") ?? null;
        });

        expect(returned.view).not.toBeNull();
        expect(returned.view?.getNPages()).toBe(1);
        expect(returned.view?.getNthPage(0).getTitle()).toBe("New window");
    });

    it("selects a page after removing a tab bar whose tabs are still referenced", async () => {
        const view = createRef<Adw.TabView>();
        const bar = createRef<Adw.TabBar>();

        const App = ({ showBar }: { showBar: boolean }) => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                {showBar && <AdwTabBar ref={bar} view={view.current} />}
                <AdwTabView ref={view}>
                    <TitledPages titles={["One", "Two"]} />
                </AdwTabView>
            </GtkBox>
        );

        const { rerender } = await render(<App showBar={false} />);
        await rerender(<App showBar />);

        const retained = [
            ...screen.getAllByRole(Gtk.AccessibleRole.TAB_LIST, { hidden: true }),
            ...screen.getAllByRole(Gtk.AccessibleRole.TAB, { hidden: true }),
        ];

        if (bar.current === null) {
            throw new Error("Expected a tab bar");
        }

        const removedBar = new WeakRef(bar.current);
        await rerender(<App showBar={false} />);
        await collectUntilReleased(removedBar);
        expect(removedBar.deref()).toBeUndefined();

        await act(() => {
            view.current?.setSelectedPage(view.current.getNthPage(1));
        });

        expect(view.current?.getSelectedPage()?.getTitle()).toBe("Two");

        for (const widget of retained) {
            expect(widget).not.toBeRooted();
        }
    });

    it.each<{ kept: string; pick: ThumbnailPick }>([
        { kept: "image", pick: (picture) => picture.getPaintable() },
        { kept: "picture", pick: (picture) => picture },
        { kept: "container", pick: (_picture, page) => page.getChild().getParent() },
    ])("keeps a page that left with its tab overview as long as its $kept", async ({ pick }) => {
        const Documents = () => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <AdwTabOverview view={view} open={view !== null}>
                    <AdwTabView ref={setView}>
                        <TitledPages titles={["Kept", "Dropped"]} />
                    </AdwTabView>
                </AdwTabOverview>
            );
        };

        const { rerender } = await render(<Documents />);
        const { held, pages } = holdFromThumbnails(pick);
        const countKept = (): number => pages.filter(isNativeHandleAlive).length;
        expect(countKept()).toBe(2);
        await rerender(<GtkBox />);
        await gcUntil(() => countKept() < 2);
        await gcUntil(() => countKept() === 0, 10);
        expect(countKept()).toBe(1);
        held.length = 0;
        await gcUntil(() => countKept() === 0);
        expect(countKept()).toBe(0);
    });

    it("reorders JSX tabs within pin groups while retaining a transferred tab's position", async () => {
        const view = createRef<Adw.TabView>();
        const other = createRef<Adw.TabView>();
        const foreign = createRef<Adw.TabPage>();
        const pages = new Map(["A", "B", "C"].map((id) => [id, createRef<Adw.TabPage>()]));

        const app = (order: string[]) => (
            <GtkBox>
                <AdwTabView ref={view}>
                    {order.map((id) => (
                        <AdwTabPage key={id} ref={pages.get(id)} title={id}>
                            <GtkEntry text={id} />
                        </AdwTabPage>
                    ))}
                </AdwTabView>
                <AdwTabView ref={other}>
                    <AdwTabPage ref={foreign} title="Foreign">
                        <GtkEntry text="Foreign" />
                    </AdwTabPage>
                </AdwTabView>
            </GtkBox>
        );

        const { rerender } = await render(app(["A", "B", "C"]));
        const nativeView = view.current;
        const nativeOther = other.current;
        const pinned = pages.get("B")?.current;
        const foreignPage = foreign.current;

        if (!nativeView || !nativeOther || !pinned || !foreignPage) {
            throw new Error("Expected tab views and pages");
        }

        await act(() => {
            nativeView.setPagePinned(pinned, true);
            nativeOther.transferPage(foreignPage, nativeView, 2);
        });

        await rerender(app(["C", "A", "B"]));

        expect(
            Array.from({ length: nativeView.getNPages() }, (_, index) => nativeView.getNthPage(index).getTitle()),
        ).toEqual(["B", "C", "Foreign", "A"]);

        expect(nativeView.getNthPage(0)).toBe(pinned);
        expect(nativeView.getNthPage(2)).toBe(foreignPage);
        await rerender(app(["A", "B", "C"]));

        expect(
            Array.from({ length: nativeView.getNPages() }, (_, index) => nativeView.getNthPage(index).getTitle()),
        ).toEqual(["B", "A", "Foreign", "C"]);

        const transferred = pages.get("C")?.current;

        if (!transferred) {
            throw new Error("Expected the transferred tab");
        }

        await act(() => nativeView.transferPage(transferred, nativeOther, 0));
        await rerender(app(["C", "B", "A"]));
        expect(nativeOther.getNthPage(0)).toBe(transferred);

        expect(
            Array.from({ length: nativeView.getNPages() }, (_, index) => nativeView.getNthPage(index).getTitle()),
        ).toEqual(["B", "A", "Foreign"]);
    });

    it("appends JSX tabs after native tabs transferred into an otherwise empty view", async () => {
        const source = createRef<Adw.TabView>();
        const target = createRef<Adw.TabView>();
        const transferred = createRef<Adw.TabPage>();

        const app = (showNew: boolean) => (
            <GtkBox>
                <AdwTabView ref={source}>
                    <AdwTabPage ref={transferred} title="Transferred">
                        <GtkEntry text="Transferred" />
                    </AdwTabPage>
                </AdwTabView>
                <AdwTabView ref={target}>
                    {showNew && (
                        <AdwTabPage title="New">
                            <GtkEntry text="New" />
                        </AdwTabPage>
                    )}
                </AdwTabView>
            </GtkBox>
        );

        const { rerender } = await render(app(false));

        await act(() => {
            if (source.current && target.current && transferred.current) {
                source.current.transferPage(transferred.current, target.current, 0);
            }
        });

        await rerender(app(true));
        expect(target.current?.getNthPage(0)).toBe(transferred.current);
        expect(target.current?.getNthPage(1).getTitle()).toBe("New");
    });
});

describe("tab views after a pinned parent tab has left", () => {
    const renderViews = async (): Promise<{ view: Adw.TabView; other: Adw.TabView }> => {
        const view = createRef<Adw.TabView>();
        const other = createRef<Adw.TabView>();

        await render(
            <GtkBox>
                <AdwTabView ref={view} />
                <AdwTabView ref={other} />
            </GtkBox>,
        );

        if (view.current === null || other.current === null) {
            throw new Error("Expected two tab views");
        }

        return { view: view.current, other: other.current };
    };

    const openTabs = (view: Adw.TabView, unpinned: string[]): { parent: Adw.TabPage; message: Adw.TabPage } => {
        const parent = view.appendPinned(new Gtk.Label({ label: "Mail" }));
        parent.setTitle("Mail");
        view.appendPinned(new Gtk.Label({ label: "Chat" })).setTitle("Chat");

        for (const title of unpinned) {
            view.append(new Gtk.Label({ label: title })).setTitle(title);
        }

        const message = view.addPage(new Gtk.Label({ label: "Message" }), parent);
        message.setTitle("Message");
        view.setSelectedPage(message);

        return { parent, message };
    };

    it.each([
        { selected: "News", neighbor: "next", unpinned: ["News"] },
        { selected: "Chat", neighbor: "previous", unpinned: [] },
    ])(
        "selects the $neighbor tab after closing a tab opened from one that moved away",
        async ({ selected, unpinned }) => {
            const { view, other } = await renderViews();
            const { parent, message } = openTabs(view, unpinned);

            await collectCriticals(async () => {
                await act(() => {
                    view.transferPage(parent, other, 0);
                    view.closePage(message);
                });
            });

            expect(pageTitles(view)).toEqual(["Chat", ...unpinned]);
            expect(view.getSelectedPage()?.getTitle()).toBe(selected);
        },
    );

    it("selects another tab after closing a tab opened from one that closed", async () => {
        const { view } = await renderViews();
        const { parent, message } = openTabs(view, []);

        view.connect("close-page", (page) => {
            view.closePageFinish(page, true);

            return true;
        });

        await collectCriticals(async () => {
            await act(() => {
                view.closePage(parent);
                view.closePage(message);
            });
        });

        expect(pageTitles(view)).toEqual(["Chat"]);
        expect(view.getSelectedPage()?.getTitle()).toBe("Chat");
    });

    it("selects another tab after a tab follows its parent to another view", async () => {
        const { view, other } = await renderViews();
        const { parent, message } = openTabs(view, []);

        await collectCriticals(async () => {
            await act(() => {
                view.transferPage(parent, other, 0);
                view.transferPage(message, other, 1);
            });
        });

        expect(view.getSelectedPage()?.getTitle()).toBe("Chat");
        expect(pageTitles(other)).toEqual(["Mail", "Message"]);
        expect(other.getSelectedPage()).toBe(message);
    });

    it("selects another tab after React removes a tab opened from one that moved away", async () => {
        const view = createRef<Adw.TabView>();
        const other = createRef<Adw.TabView>();
        const parent = createRef<Adw.TabPage>();
        const message = createRef<Adw.TabPage>();

        const App = ({ showMessage }: { showMessage: boolean }) => (
            <GtkBox>
                <AdwTabView ref={view}>
                    <AdwTabPage ref={parent} title="Mail">
                        <GtkBox />
                    </AdwTabPage>
                    <AdwTabPage title="Chat">
                        <GtkBox />
                    </AdwTabPage>
                    {showMessage && (
                        <AdwTabPage ref={message} parent={parent.current} title="Message">
                            <GtkBox />
                        </AdwTabPage>
                    )}
                </AdwTabView>
                <AdwTabView ref={other} />
            </GtkBox>
        );

        const { rerender } = await render(<App showMessage={false} />);

        await act(() => {
            view.current?.setPagePinned(view.current.getNthPage(0), true);
            view.current?.setPagePinned(view.current.getNthPage(1), true);
        });

        await rerender(<App showMessage />);

        await act(() => {
            if (view.current && other.current && parent.current && message.current) {
                view.current.setSelectedPage(message.current);
                view.current.transferPage(parent.current, other.current, 0);
            }
        });

        await collectCriticals(() => rerender(<App showMessage={false} />));
        expect(pageTitles(view.current)).toEqual(["Chat"]);
        expect(view.current?.getSelectedPage()?.getTitle()).toBe("Chat");
    });
});

describe("closing JSX tabs", () => {
    it("keeps a page React still renders when nothing handles its close request, and warns", async () => {
        const view = createRef<Adw.TabView>();
        const stderr = observeStderr();

        await render(
            <AdwTabView ref={view}>
                <TitledPages titles={["First", "Second"]} />
            </AdwTabView>,
        );

        await requestClose(view.current, "Second");
        expect(pageTitles(view.current)).toEqual(["First", "Second"]);
        expect(stderr).toHaveBeenCalled();
    });

    it("closes a page once onClosePage removes it from state", async () => {
        const view = createRef<Adw.TabView>();

        const App = () => {
            const [titles, setTitles] = useState(["First", "Second"]);

            return (
                <AdwTabView
                    ref={view}
                    onClosePage={(page, self) => {
                        setTitles((current) => current.filter((title) => title !== page.getTitle()));
                        self.closePageFinish(page, true);

                        return true;
                    }}
                >
                    <TitledPages titles={titles} />
                </AdwTabView>
            );
        };

        await render(<App />);
        await requestClose(view.current, "Second");
        expect(pageTitles(view.current)).toEqual(["First"]);
    });

    it("closes a page that onClosePage removes from state without finishing the close", async () => {
        const view = createRef<Adw.TabView>();

        const App = () => {
            const [titles, setTitles] = useState(["First", "Second"]);

            return (
                <AdwTabView
                    ref={view}
                    onClosePage={(page) => {
                        setTitles((current) => current.filter((title) => title !== page.getTitle()));

                        return true;
                    }}
                >
                    <TitledPages titles={titles} />
                </AdwTabView>
            );
        };

        await render(<App />);
        await requestClose(view.current, "Second");
        expect(pageTitles(view.current)).toEqual(["First"]);
    });

    it("lets a close-page handler connected with useSignal answer the request", async () => {
        const view = createRef<Adw.TabView>();

        const App = () => {
            const [instance, setInstance] = useState<Adw.TabView | null>(null);
            const [titles, setTitles] = useState(["First", "Second"]);

            useSignal(instance, "close-page", (page) => {
                setTitles((current) => current.filter((title) => title !== page.getTitle()));
                instance?.closePageFinish(page, true);

                return true;
            });

            return (
                <AdwTabView
                    ref={(tabView) => {
                        view.current = tabView;
                        setInstance(tabView);
                    }}
                >
                    <TitledPages titles={titles} />
                </AdwTabView>
            );
        };

        await render(<App />);
        await requestClose(view.current, "Second");
        expect(pageTitles(view.current)).toEqual(["First"]);
    });

    it("lets libadwaita close the page when onClosePage returns false", async () => {
        const view = createRef<Adw.TabView>();

        await render(
            <AdwTabView ref={view} onClosePage={() => false}>
                <TitledPages titles={["First", "Second"]} />
            </AdwTabView>,
        );

        await requestClose(view.current, "Second");
        expect(pageTitles(view.current)).toEqual(["First"]);
    });
});
