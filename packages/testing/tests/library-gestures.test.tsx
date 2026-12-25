import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import type * as WebKit from "@gtkx/gi/webkit";
import {
    AdwCarousel,
    type AdwCarouselProps,
    AdwNavigationPage,
    AdwNavigationView,
    AdwSidebar,
    AdwSidebarItem,
    AdwSidebarSection,
    AdwTabBar,
    AdwTabPage,
    AdwTabView,
} from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkColorChooserWidget,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkEntry,
    GtkEventControllerMotion,
    GtkGestureClick,
    GtkLabel,
    GtkMenuButton,
    GtkNoSelection,
    GtkNotebook,
    GtkNotebookPage,
    GtkPasswordEntry,
    GtkPopover,
    GtkScrolledWindow,
    GtkSearchEntry,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

const createMenu = (label: string): Gio.Menu => {
    const menu = new Gio.Menu();
    menu.append(label, "app.act");

    return menu;
};

type TabbedPagesProps = {
    onClosePage?: (page: Adw.TabPage) => boolean;
    onSetupMenu?: (page: Adw.TabPage | null) => void;
};

const TabbedPages = ({ onClosePage, onSetupMenu }: TabbedPagesProps) => {
    const [view, setView] = useState<Adw.TabView | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <AdwTabBar view={view} autohide={false} />
            <AdwTabView
                ref={setView}
                menuModel={createMenu("Close tab")}
                onClosePage={onClosePage}
                onSetupMenu={onSetupMenu}
            >
                <AdwTabPage title="First">
                    <GtkLabel label="First page" />
                </AdwTabPage>
                <AdwTabPage title="Second">
                    <GtkLabel label="Second page" />
                </AdwTabPage>
            </AdwTabView>
        </GtkBox>
    );
};

/** The icon inside an entry, which GTK does not expose as an accessible object. */
const getIcon = (entry: Gtk.Widget): Gtk.Widget => {
    const icon = entry.getLastChild();

    if (!(icon instanceof Gtk.Image)) {
        throw new TypeError("Expected the entry to end with an icon");
    }

    return icon;
};

describe("presses on the gestures a widget library adds", () => {
    it("opens the menu of the tab it right-clicks", async () => {
        const opened: (string | null | undefined)[] = [];
        await render(<TabbedPages onSetupMenu={(page) => opened.push(page?.title)} />);
        await userEvent.pointer(await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Second" }), "[MouseRight]");
        expect(opened[0]).toBe("Second");
        expect(await screen.findByText("Close tab")).toBeVisible();
    });

    it("closes the tab it middle-clicks", async () => {
        const closed: string[] = [];
        await render(
            <TabbedPages
                onClosePage={(page) => {
                    closed.push(page.title);

                    return true;
                }}
            />,
        );
        await userEvent.pointer(await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Second" }), "[MouseMiddle]");
        expect(closed).toEqual(["Second"]);
    });

    it("opens the menu of the sidebar item it right-clicks", async () => {
        const opened: (string | null | undefined)[] = [];
        await render(
            <AdwSidebar menuModel={createMenu("Rename")} onSetupMenu={(item) => opened.push(item?.title)}>
                <AdwSidebarSection title="Places">
                    <AdwSidebarItem title="Files" />
                    <AdwSidebarItem title="Music" />
                </AdwSidebarSection>
            </AdwSidebar>,
        );
        await userEvent.pointer(await screen.findByText("Music"), "[MouseRight]");
        expect(opened[0]).toBe("Music");
        expect(await screen.findByText("Rename")).toBeVisible();
    });

    it("opens the header menu of the column title it right-clicks", async () => {
        await render(
            <GtkColumnView model={<GtkNoSelection model={<GtkStringList strings={["a"]} />} />}>
                <GtkColumnViewColumn title="Name" headerMenu={createMenu("Hide")} />
            </GtkColumnView>,
        );
        await userEvent.pointer(await screen.findByText("Name"), "[MouseRight]");
        expect(await screen.findByText("Hide")).toBeVisible();
    });

    it("picks the color of the swatch it clicks", async () => {
        await render(<GtkColorChooserWidget name="chooser" useAlpha={false} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.RADIO, { name: "Red" }));
        expect(screen.getByName("chooser", { as: Gtk.ColorChooserWidget }).getRgba().toString()).toBe("rgb(224,27,36)");
    });

    it("clears a search entry by the icon it clicks", async () => {
        await render(<GtkSearchEntry name="search" text="needle" />);
        const search = screen.getByName("search", { as: Gtk.SearchEntry });
        await userEvent.click(getIcon(search));
        expect(search.getText()).toBe("");
    });

    it("shows a password by the icon it clicks", async () => {
        await render(<GtkPasswordEntry name="password" text="secret" showPeekIcon />);
        const password = screen.getByName("password", { as: Gtk.PasswordEntry });
        const text = password.getFirstChild();
        await userEvent.click(getIcon(password));
        expect(text instanceof Gtk.Text && text.getVisibility()).toBe(true);
    });

    it("counts the presses of each click on their own", async () => {
        const presses: number[] = [];
        const released = vi.fn();
        const stopped = vi.fn();
        await render(
            <GtkBox
                controllers={
                    <GtkGestureClick
                        propagationPhase={Gtk.PropagationPhase.CAPTURE}
                        onPressed={(nPress) => presses.push(nPress)}
                        onReleased={released}
                        onStopped={stopped}
                    />
                }
            >
                <GtkColorChooserWidget useAlpha={false} />
            </GtkBox>,
        );
        const swatch = screen.getByRole(Gtk.AccessibleRole.RADIO, { name: "Red" });
        await userEvent.click(swatch);
        expect(stopped).toHaveBeenCalledTimes(1);
        await userEvent.click(swatch);
        await userEvent.dblClick(swatch);
        expect(presses).toEqual([1, 1, 1, 2]);
        expect(released).toHaveBeenCalledTimes(4);
        expect(stopped).toHaveBeenCalledTimes(3);
    });

    it("clicks a web page at the point", async () => {
        const web = createRef<WebKit.WebView>();
        const onContextMenu = vi.fn(() => true);
        await render(<WebKitWebView ref={web} widthRequest={200} heightRequest={100} onContextMenu={onContextMenu} />);
        const view = web.current;

        if (view === null) {
            throw new TypeError("Expected the web view to be mounted");
        }

        view.loadHtml("<title>idle</title><body onclick='document.title = `${event.clientX},${event.clientY}`'>", null);
        await waitFor(() => expect(view.getTitle()).toBe("idle"), { timeout: 20_000 });
        await userEvent.click(view, { x: 30, y: 40 });
        await waitFor(() => expect(view.getTitle()).toBe("30,40"));
        await userEvent.pointer(view, "[MouseRight]");
        await waitFor(() => expect(onContextMenu).toHaveBeenCalledOnce());
    }, 40_000);

    it("presses an entry's icon at the point it clicks", async () => {
        const onIconPress = vi.fn();
        await render(
            <GtkEntry
                name="entry"
                secondaryIconName="edit-clear-symbolic"
                onIconPress={onIconPress}
                widthRequest={200}
            />,
        );
        const entry = screen.getByName("entry", { as: Gtk.Entry });
        const area = entry.getIconArea(Gtk.EntryIconPosition.SECONDARY);
        await userEvent.click(entry, { x: area.x + area.width / 2, y: area.y + area.height / 2 });
        expect(onIconPress).toHaveBeenCalledExactlyOnceWith(Gtk.EntryIconPosition.SECONDARY, entry);
    });
});

const recordCrossings = (log: string[], name: string) => (
    <GtkEventControllerMotion
        onNotifyContainsPointer={(isContaining) => log.push(`${name} contains ${isContaining}`)}
        onEnter={() => log.push(`${name} enter`)}
        onMotion={() => log.push(`${name} motion`)}
        onLeave={() => log.push(`${name} leave`)}
    />
);

describe("presses beside the gestures a widget library adds", () => {
    it("reaches the gestures an app adds around the library's, in GTK's order", async () => {
        const presses: [string, number, number, number][] = [];
        const listen = (name: string, phase: Gtk.PropagationPhase) => (
            <GtkGestureClick
                key={name}
                button={0}
                propagationPhase={phase}
                onPressed={(_nPress, x, y, self) => presses.push([name, x, y, self.getCurrentButton()])}
            />
        );
        await render(
            <GtkEntry
                name="entry"
                text="Text"
                controllers={[
                    listen("bubble", Gtk.PropagationPhase.BUBBLE),
                    listen("capture", Gtk.PropagationPhase.CAPTURE),
                ]}
            />,
        );
        const entry = screen.getByName("entry");
        await userEvent.pointer(entry, "[MouseRight]", { x: 20, y: 10 });
        expect(presses).toEqual([["capture", expect.closeTo(20, 3), expect.closeTo(10, 3), Gdk.BUTTON_SECONDARY]]);
        expect(await screen.findByText("Paste")).toBeVisible();
    });

    it("only closes a popover that is open elsewhere", async () => {
        const onSetupMenu = vi.fn();
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkMenuButton
                    label="Menu"
                    popover={
                        <GtkPopover name="popover">
                            <GtkLabel label="Inside" />
                        </GtkPopover>
                    }
                />
                <TabbedPages onSetupMenu={onSetupMenu} />
            </GtkBox>,
        );
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        const popover = await screen.findByName("popover");
        const tab = screen.getByRole(Gtk.AccessibleRole.TAB, { name: "Second" });
        await userEvent.pointer(tab, "[MouseRight]");
        expect(popover.getVisible()).toBe(false);
        expect(onSetupMenu).not.toHaveBeenCalled();
        await userEvent.pointer(tab, "[MouseRight]");
        expect(onSetupMenu).toHaveBeenCalled();
    });

    it("gives the app's gestures the modifiers held with the keyboard", async () => {
        const states: number[] = [];
        await render(
            <GtkBox
                controllers={
                    <GtkGestureClick
                        button={Gdk.BUTTON_SECONDARY}
                        propagationPhase={Gtk.PropagationPhase.CAPTURE}
                        onPressed={(_nPress, _x, _y, self) => states.push(self.getCurrentEventState())}
                    />
                }
            >
                <GtkEntry name="entry" />
            </GtkBox>,
        );
        const user = userEvent.setup();
        const entry = screen.getByName("entry");
        await user.keyboard(entry, "{Control>}");
        await user.pointer(entry, "[MouseRight]");
        await user.keyboard(entry, "{/Control}");
        expect(states).toEqual([Gdk.ModifierType.CONTROL_MASK]);
    });

    it("gives the app's gestures a press on a library's widget that is scrolled out of view", async () => {
        const onPressed = vi.fn();
        await render(
            <GtkScrolledWindow widthRequest={200} heightRequest={100}>
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkLabel label="Top" heightRequest={400} />
                    <GtkEntry
                        name="entry"
                        controllers={
                            <GtkGestureClick
                                button={Gdk.BUTTON_SECONDARY}
                                propagationPhase={Gtk.PropagationPhase.CAPTURE}
                                onPressed={onPressed}
                            />
                        }
                    />
                </GtkBox>
            </GtkScrolledWindow>,
        );
        await userEvent.pointer(screen.getByName("entry"), "[MouseRight]");
        expect(onPressed).toHaveBeenCalledOnce();
    });

    it("leaves the pointer over the widgets it was hovered onto", async () => {
        const log: string[] = [];
        await render(
            <GtkBox controllers={recordCrossings(log, "box")}>
                <GtkSearchEntry name="search" text="needle" />
            </GtkBox>,
        );
        const icon = getIcon(screen.getByName("search"));
        await userEvent.hover(icon);
        await userEvent.click(icon);
        expect(log.filter((event) => event !== "box motion")).toEqual(["box contains true", "box enter"]);
        await userEvent.unhover(screen.getByName("search"));
        expect(log.filter((event) => event !== "box motion")).toEqual([
            "box contains true",
            "box enter",
            "box leave",
            "box contains false",
        ]);
    });

    it("sends no display event to the content of a notebook and a navigation view", async () => {
        const events: (Gdk.Event | null)[] = [];
        await render(
            <GtkNotebook>
                <GtkNotebookPage tabLabel="Tab">
                    <AdwNavigationView>
                        <AdwNavigationPage title="Page">
                            <GtkLabel
                                label="Content"
                                controllers={
                                    <GtkGestureClick
                                        button={0}
                                        onPressed={(_nPress, _x, _y, self) => events.push(self.getCurrentEvent())}
                                    />
                                }
                            />
                        </AdwNavigationPage>
                    </AdwNavigationView>
                </GtkNotebookPage>
            </GtkNotebook>,
        );
        const content = await screen.findByText("Content");
        await userEvent.pointer(content, "[MouseRight]");
        await userEvent.click(content);
        expect(events).toEqual([null, null]);
    });
});

const CarouselInWindow = (props: AdwCarouselProps) => (
    <GtkScrolledWindow name="around" widthRequest={200} heightRequest={100}>
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <AdwCarousel {...props}>
                {["One", "Two", "Three"].map((page) => (
                    <GtkLabel key={page} label={page} hexpand widthRequest={150} heightRequest={50} />
                ))}
            </AdwCarousel>
            <GtkLabel label="Below" heightRequest={300} />
        </GtkBox>
    </GtkScrolledWindow>
);

const getScrolledDistance = (): number =>
    screen.getByName("around", { as: Gtk.ScrolledWindow }).getVadjustment().getValue();

describe("scrolls on the handlers a widget library adds", () => {
    it.each([1, 0.6])("turns the page of a carousel by %s notches", async (notches) => {
        const carousel = createRef<Adw.Carousel>();
        await render(<CarouselInWindow ref={carousel} />);
        await userEvent.scroll(screen.getByText("One"), { y: notches });
        await waitFor(() => expect(carousel.current?.getPosition()).toBe(1));
        expect(getScrolledDistance()).toBe(0);
    });

    it.each(["allowScrollWheel", "interactive"])(
        "scrolls the window around a carousel with %s off by pixels",
        async (prop) => {
            await render(<CarouselInWindow {...{ [prop]: false }} />);
            await userEvent.scroll(screen.getByText("One"), { y: 30 });
            expect(getScrolledDistance()).toBe(30);
        },
    );
});
