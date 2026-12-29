import type * as Adw from "@gtkx/gi/adw";
import type * as Gio from "@gtkx/gi/gio";
import { ParamFlags, paramSpecObject } from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwNavigationPage,
    AdwNavigationView,
    AdwToggle,
    AdwToggleGroup,
    AdwViewStack,
    AdwViewStackPage,
} from "@gtkx/jsx/adw";
import { GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkButton,
    GtkGridLayoutChild,
    GtkLabel,
    GtkPaned,
    GtkStack,
    GtkStackPage,
    type GtkWidgetProps,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render, screen } from "@gtkx/testing";
import { createRef, type Ref } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const PLACES = ["first", "second", "third"];

const label = (text: string): Gtk.Label => new Gtk.Label({ label: text });

const DocumentActions = ({ isOpen }: { isOpen: boolean }) =>
    isOpen && <GSimpleActionGroup prefix="document" actions={<GSimpleAction name="save" />} />;

const SaveButton = ({ open }: { open: string }) => (
    <GtkButton
        label="Save"
        actionName="document.save"
        actionGroups={["a", "b"].map((id) => (
            <DocumentActions key={id} isOpen={id === open} />
        ))}
    />
);

const DocumentAction = ({ isOpen }: { isOpen: boolean }) => isOpen && <GSimpleAction name="save" />;

const toggles = (names: string[], group: Ref<Adw.ToggleGroup>, activeName?: string) => (
    <AdwToggleGroup ref={group} activeName={activeName}>
        {names.map((name, index) => (
            <AdwToggle key={PLACES[index]} name={name} label={name} />
        ))}
    </AdwToggleGroup>
);

const pages = (tags: string[], view: Ref<Adw.NavigationView>) => (
    <AdwNavigationView ref={view}>
        {tags.map((tag, index) => (
            <AdwNavigationPage key={PLACES[index]} tag={tag} title={tag}>
                <GtkLabel />
            </AdwNavigationPage>
        ))}
    </AdwNavigationView>
);

const OpenToggle = ({ id, open }: { id: string; open: string }) => id === open && <AdwToggle name="open" label={id} />;

const OpenPage = ({ id, open }: { id: string; open: string }) =>
    id === open && (
        <AdwNavigationPage tag="open" title={id}>
            <GtkLabel />
        </AdwNavigationPage>
    );

class FrameWidgetBase extends Gtk.Widget {
    declare content: Gtk.Widget | null;

    override vfuncConstructed(): void {
        super.vfuncConstructed();

        this.connect("notify::content", () => {
            this.getFirstChild()?.unparent();
            this.content?.setParent(this);
        });
    }

    override vfuncUnroot(): void {
        this.getFirstChild()?.unparent();
        super.vfuncUnroot();
    }
}

const FrameWidget = registerClass(FrameWidgetBase, {
    typeName: "GtkxHandoverFrame",
    properties: { content: paramSpecObject("content", null, null, Gtk.Widget, ParamFlags.READWRITE) },
    classInit(klass: Gtk.WidgetClass) {
        klass.setLayoutManagerType(Gtk.BinLayout);
    },
});

const Frame = createElementComponent<GtkWidgetProps<InstanceType<typeof FrameWidget>>>(
    "GtkxHandoverFrame",
    FrameWidget,
);

describe("a widget given to a widget prop", () => {
    it("moves out of an element that unmounts", async () => {
        const [a, b] = [label("a"), label("b")];
        const { rerender } = await render(<GtkPaned startChild={a} endChild={<GtkPaned startChild={b} />} />);
        await rerender(<GtkPaned startChild={a} endChild={b} />);
        expect(b.getParent()).toBe(a.getParent());
    });

    it("swaps with that of a sibling", async () => {
        const [a, b] = [label("a"), label("b")];

        const ui = (first: Gtk.Label, second: Gtk.Label) => (
            <GtkBox>
                <GtkPaned startChild={first} />
                <GtkPaned startChild={second} />
            </GtkBox>
        );

        const { rerender } = await render(ui(a, b));
        const [first, second] = [a.getParent(), b.getParent()];
        await rerender(ui(b, a));
        expect(b.getParent()).toBe(first);
        expect(a.getParent()).toBe(second);
    });

    it("swaps with that of another prop of its element", async () => {
        const paned = createRef<Gtk.Paned>();
        const [a, b] = [label("a"), label("b")];
        const { rerender } = await render(<GtkPaned ref={paned} startChild={a} endChild={b} />);
        await rerender(<GtkPaned ref={paned} startChild={b} endChild={a} />);
        expect(paned.current?.getStartChild()).toBe(b);
        expect(paned.current?.getEndChild()).toBe(a);
    });

    it("trades places with an element", async () => {
        const paned = createRef<Gtk.Paned>();
        const held = label("held");
        const element = <GtkLabel key="element" label="element" />;
        const { rerender } = await render(<GtkPaned ref={paned} startChild={element} endChild={held} />);
        await rerender(<GtkPaned ref={paned} startChild={held} endChild={element} />);
        expect(paned.current?.getStartChild()).toBe(held);
        expect(paned.current?.getEndChild()).toBe(screen.getByText("element"));
        await rerender(<GtkPaned ref={paned} startChild={element} endChild={held} />);
        expect(paned.current?.getStartChild()).toBe(screen.getByText("element"));
        expect(paned.current?.getEndChild()).toBe(held);
    });

    it("goes to the element that replaces the one that held it", async () => {
        const held = label("held");
        const { rerender } = await render(<GtkPaned key="a" startChild={held} />);
        await rerender(<GtkPaned key="b" startChild={held} />);
        expect(held.getRoot()).not.toBeNull();
    });

    it.each([
        { change: "replaces the one it was the titlebar of", isRemovedFirst: false },
        { change: "mounts after the one it was the titlebar of is gone", isRemovedFirst: true },
    ])("becomes the titlebar of a window that $change", async ({ isRemovedFirst }) => {
        const window = createRef<Gtk.Window>();
        const held = label("held");
        const ui = (key: string) => <GtkWindow key={key} ref={window} titlebar={held} visible />;
        const { rerender } = await render(ui("a"));
        const replaced = window.current;

        const criticals = await collectCriticals(async () => {
            if (isRemovedFirst) {
                await rerender(null);
            }

            await rerender(ui("b"));
        });

        expect(window.current).not.toBe(replaced);
        expect(window.current?.getTitlebar()).toBe(held);
        expect(held.getRoot()).toBe(window.current);
        expect(held.getMapped()).toBe(true);
        expect(criticals).toEqual([]);
    });

    it("comes back with an element that mounts again", async () => {
        const held = label("held");
        const ui = (isShown: boolean) => <GtkBox>{isShown && <GtkPaned startChild={held} />}</GtkBox>;
        const { rerender } = await render(ui(true));
        await rerender(ui(false));
        await rerender(ui(true));
        expect(held.getRoot()).not.toBeNull();
    });

    it("stays in a removed page that is still on screen until another element takes it", async () => {
        const view = createRef<Adw.NavigationView>();
        const held = label("held");

        const ui = (isOpen: boolean, content: Gtk.Label | null) => (
            <GtkBox>
                <AdwNavigationView ref={view}>
                    <AdwNavigationPage tag="home" title="home">
                        <GtkLabel />
                    </AdwNavigationPage>
                    {isOpen && (
                        <AdwNavigationPage tag="open" title="open">
                            <GtkPaned startChild={held} />
                        </AdwNavigationPage>
                    )}
                </AdwNavigationView>
                <GtkPaned startChild={content} />
            </GtkBox>
        );

        const { rerender } = await render(ui(true, null));
        const parent = held.getParent();
        view.current?.pushByTag("open");
        await rerender(ui(false, null));
        expect(view.current?.visiblePage?.title).toBe("open");
        expect(held.getParent()).toBe(parent);
        await rerender(ui(false, held));
        expect(held.getParent()).not.toBe(parent);
        expect(held.getRoot()).not.toBeNull();
    });

    it("moves between elements of a registered class", async () => {
        const [a, b] = [label("a"), label("b")];

        const ui = (first: Gtk.Label, second: Gtk.Label) => (
            <GtkBox>
                <Frame content={first} />
                <Frame content={second} />
            </GtkBox>
        );

        const { rerender } = await render(ui(a, b));
        const [first, second] = [a.getParent(), b.getParent()];
        await rerender(ui(b, a));
        expect(b.getParent()).toBe(first);
        expect(a.getParent()).toBe(second);
    });

    it("stays in place when an element that only refers to it unmounts", async () => {
        const entry = new Gtk.Entry();

        const ui = (isNamed: boolean) => (
            <GtkBox>
                {isNamed && <GtkLabel label="Name" mnemonicWidget={entry} />}
                <GtkPaned startChild={entry} />
            </GtkBox>
        );

        const { rerender } = await render(ui(true));
        const parent = entry.getParent();
        await rerender(ui(false));
        expect(entry.getParent()).toBe(parent);
    });
});

describe("a layout manager given to a widget", () => {
    it("swaps with that of a sibling, and each widget keeps its props and layout children", async () => {
        const [first, second] = [createRef<Gtk.Box>(), createRef<Gtk.Box>()];
        const child = createRef<Gtk.GridLayoutChild>();
        const [a, b] = [new Gtk.GridLayout(), new Gtk.GridLayout()];

        const ui = (x: Gtk.LayoutManager, y: Gtk.LayoutManager) => (
            <GtkBox>
                <GtkBox ref={first} layoutManager={x}>
                    <GtkGridLayoutChild ref={child} column={2}>
                        <GtkLabel />
                    </GtkGridLayoutChild>
                </GtkBox>
                <GtkBox ref={second} layoutManager={y} />
            </GtkBox>
        );

        const { rerender } = await render(ui(a, b));
        await rerender(ui(b, a));
        expect(first.current?.getLayoutManager()).toBe(b);
        expect(second.current?.getLayoutManager()).toBe(a);
        expect(child.current?.getLayoutManager()).toBe(b);
        expect(child.current?.getColumn()).toBe(2);
    });

    it("swaps while the widgets change the props that it holds", async () => {
        const [first, second] = [createRef<Gtk.Box>(), createRef<Gtk.Box>()];
        const [a, b] = [new Gtk.BoxLayout(), new Gtk.BoxLayout()];

        const ui = (x: Gtk.LayoutManager, y: Gtk.LayoutManager, orientation: Gtk.Orientation) => (
            <GtkBox>
                <GtkBox ref={first} layoutManager={x} orientation={orientation} spacing={4} />
                <GtkBox ref={second} layoutManager={y} orientation={orientation} spacing={8} />
            </GtkBox>
        );

        const { rerender } = await render(ui(a, b, Gtk.Orientation.HORIZONTAL));
        await rerender(ui(b, a, Gtk.Orientation.VERTICAL));
        expect([first.current?.getLayoutManager(), second.current?.getLayoutManager()]).toEqual([b, a]);
        expect([b.getOrientation(), b.getSpacing()]).toEqual([Gtk.Orientation.VERTICAL, 4]);
        expect([a.getOrientation(), a.getSpacing()]).toEqual([Gtk.Orientation.VERTICAL, 8]);
    });

    it("goes to the element that replaces the one that held it", async () => {
        const box = createRef<Gtk.Box>();
        const manager = new Gtk.BoxLayout();
        const { rerender } = await render(<GtkBox key="a" ref={box} layoutManager={manager} />);
        await rerender(<GtkBox key="b" ref={box} layoutManager={manager} />);
        expect(box.current?.getLayoutManager()).toBe(manager);
    });
});

describe("action groups with the same prefix", () => {
    it("take turns to give their widget its actions", async () => {
        const { rerender } = await render(<SaveButton open="a" />);
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" });
        const seen = [button.getSensitive()];

        for (const open of ["b", "a"]) {
            await rerender(<SaveButton open={open} />);
            seen.push(button.getSensitive());
        }

        expect(seen).toEqual([true, true, true]);
    });

    it("swap their prefixes", async () => {
        const [onOpen, onClose] = [vi.fn(), vi.fn()];

        const ui = (first: string, second: string) => (
            <GtkButton
                label="Run"
                actionGroups={
                    <>
                        <GSimpleActionGroup prefix={first} actions={<GSimpleAction name="run" onActivate={onOpen} />} />
                        <GSimpleActionGroup
                            prefix={second}
                            actions={<GSimpleAction name="run" onActivate={onClose} />}
                        />
                    </>
                }
            />
        );

        const { rerender } = await render(ui("a", "b"));
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Run" });
        await rerender(ui("b", "a"));
        expect(button.activateAction("a.run", null)).toBe(true);
        expect(onClose).toHaveBeenCalledOnce();
        expect(button.activateAction("b.run", null)).toBe(true);
        expect(onOpen).toHaveBeenCalledOnce();
    });
});

it("keeps the action of an element that takes the name of one that goes", async () => {
    const group = createRef<Gio.SimpleActionGroup>();

    const ui = (open: string) => (
        <GtkButton
            actionGroups={
                <GSimpleActionGroup
                    ref={group}
                    prefix="document"
                    actions={["a", "b"].map((id) => (
                        <DocumentAction key={id} isOpen={id === open} />
                    ))}
                />
            }
        />
    );

    const { rerender } = await render(ui("b"));
    await rerender(ui("a"));
    expect(group.current?.listActions()).toEqual(["save"]);
});

describe("a name that is unique among siblings", () => {
    it("moves between toggles, and the active one stays the one with the active name", async () => {
        const group = createRef<Adw.ToggleGroup>();
        const { rerender } = await render(toggles(["board", "list"], group, "board"));
        await rerender(toggles(["list", "board"], group, "board"));
        expect(group.current?.getToggle(group.current.active)?.label).toBe("board");
    });

    it("moves to the toggles before a removed one", async () => {
        const group = createRef<Adw.ToggleGroup>();
        const { rerender } = await render(toggles(["board", "list", "map"], group));
        await rerender(toggles(["list", "map"], group));
        expect(group.current?.getToggleByName("list")?.label).toBe("list");
        expect(group.current?.getToggleByName("map")?.label).toBe("map");
        expect(group.current?.getToggleByName("board")).toBeNull();
    });

    it("moves to a toggle that mounts before the one that has it goes", async () => {
        const group = createRef<Adw.ToggleGroup>();

        const ui = (open: string) => (
            <AdwToggleGroup ref={group}>
                <OpenToggle id="a" open={open} />
                <OpenToggle id="b" open={open} />
            </AdwToggleGroup>
        );

        const { rerender } = await render(ui("b"));
        await rerender(ui("a"));
        expect(group.current?.getToggleByName("open")?.label).toBe("a");
    });

    it("reports the active name once a render has given the active toggle another", async () => {
        const group = createRef<Adw.ToggleGroup>();
        const onNotifyActiveName = vi.fn<(name: string | null) => void>();

        const ui = (first: string, second: string) => (
            <AdwToggleGroup ref={group} onNotifyActiveName={onNotifyActiveName}>
                <AdwToggle name={first} label={first} />
                <AdwToggle name={second} label={second} />
            </AdwToggleGroup>
        );

        const { rerender } = await render(ui("board", "list"));
        onNotifyActiveName.mockClear();
        await rerender(ui("list", "board"));
        expect(onNotifyActiveName.mock.calls.map(([name]) => name)).toEqual(["list"]);
    });

    it("moves between navigation pages", async () => {
        const view = createRef<Adw.NavigationView>();
        const { rerender } = await render(pages(["home", "about", "help"], view));
        await rerender(pages(["home", "help", "about"], view));
        expect(view.current?.findPage("about")?.title).toBe("about");
        expect(view.current?.findPage("help")?.title).toBe("help");
    });

    it("moves to a navigation page that mounts before the one that has it goes", async () => {
        const view = createRef<Adw.NavigationView>();

        const ui = (open: string) => (
            <AdwNavigationView ref={view}>
                <AdwNavigationPage tag="home" title="home">
                    <GtkLabel />
                </AdwNavigationPage>
                <OpenPage id="a" open={open} />
                <OpenPage id="b" open={open} />
            </AdwNavigationView>
        );

        const { rerender } = await render(ui("b"));
        await rerender(ui("a"));
        expect(view.current?.findPage("open")?.title).toBe("a");
    });

    it("goes to the page that replaces the visible one", async () => {
        const view = createRef<Adw.NavigationView>();

        const ui = (key: string) => (
            <AdwNavigationView ref={view}>
                <AdwNavigationPage key={key} tag="home" title={key}>
                    <GtkLabel />
                </AdwNavigationPage>
            </AdwNavigationView>
        );

        const { rerender } = await render(ui("a"));
        await rerender(ui("b"));
        expect(view.current?.findPage("home")?.title).toBe("b");
        expect(view.current?.visiblePage?.title).toBe("b");
    });

    it("goes to the pages that replace those of the navigation stack", async () => {
        const view = createRef<Adw.NavigationView>();

        const ui = (key: string) => (
            <AdwNavigationView ref={view}>
                {["home", "detail"].map((tag) => (
                    <AdwNavigationPage key={key + tag} tag={tag} title={key + tag}>
                        <GtkLabel />
                    </AdwNavigationPage>
                ))}
            </AdwNavigationView>
        );

        const { rerender } = await render(ui("old "));
        view.current?.pushByTag("detail");
        await rerender(ui("new "));
        expect(view.current?.visiblePage?.title).toBe("new detail");
        view.current?.pop();
        expect(view.current?.visiblePage?.title).toBe("new home");
        expect(view.current?.findPage("detail")?.title).toBe("new detail");
    });

    it.each([
        ["AdwViewStack", AdwViewStack, AdwViewStackPage],
        ["GtkStack", GtkStack, GtkStackPage],
    ] as const)("moves between the pages of %s without a warning", async (_, Stack, Page) => {
        const stack = createRef<Adw.ViewStack & Gtk.Stack>();

        const ui = (names: string[], visible: string) => (
            <Stack ref={stack} visibleChildName={visible}>
                {names.map((name, index) => (
                    <Page key={PLACES[index]} name={name}>
                        <GtkLabel label={PLACES[index]} />
                    </Page>
                ))}
                <GtkLabel label="unnamed" />
            </Stack>
        );

        const { rerender } = await render(ui(["board", "list"], "board"));
        const criticals = await collectCriticals(() => rerender(ui(["list", "board"], "list")));
        expect(criticals).toEqual([]);
        expect(stack.current?.getChildByName("list")).toBe(screen.getByText("first"));
        expect(stack.current?.getVisibleChild()).toBe(screen.getByText("first"));
    });

    it("reports the name of the visible page once pages have traded theirs", async () => {
        const onNotifyVisibleChildName = vi.fn<(name: string | null) => void>();

        const ui = (names: string[]) => (
            <GtkStack onNotifyVisibleChildName={onNotifyVisibleChildName}>
                {names.map((name, index) => (
                    <GtkStackPage key={PLACES[index]} name={name}>
                        <GtkLabel />
                    </GtkStackPage>
                ))}
            </GtkStack>
        );

        const { rerender } = await render(ui(["board", "list"]));
        onNotifyVisibleChildName.mockClear();
        await rerender(ui(["list", "board"]));
        expect(onNotifyVisibleChildName.mock.calls.map(([name]) => name)).toEqual(["list"]);
    });
});
