import type * as GObject from "@gtkx/gi/gobject";
import { DropDown, ListView } from "@gtkx/components";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwDialog,
    AdwInlineViewSwitcher,
    AdwToggle,
    AdwToggleGroup,
    AdwViewStack,
    AdwViewStackPage,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GListStore, GMenu, GMenuItem, GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkDropDown,
    GtkEventControllerKey,
    GtkLabel,
    GtkListView,
    GtkMenuButton,
    GtkShortcut,
    GtkShortcutController,
    GtkSingleSelection,
    GtkStack,
    GtkStackPage,
    GtkStringObject,
    GtkTextBuffer,
    GtkTextTag,
    GtkTextTagTable,
    GtkTextView,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { createRef, type ReactNode, type RefCallback, type RefObject, useEffect, useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type Read = (object: GObject.Object | null) => unknown;
type CleanupCase = { name: string; content: (ref: RefCallback<GObject.Object>) => ReactNode; read: Read };

const ITEMS = ["One", "Two"].map((name) => ({ id: name, value: name }));
const words = Gtk.StringList.new(["One", "Two"]);

const getItemCount: Read = (model) =>
    model instanceof Gio.ListModel || model instanceof Gio.MenuModel ? model.getNItems() : 0;

const renderStack = (ref: RefCallback<GObject.Object>): ReactNode => (
    <GtkStack ref={ref} visibleChildName="second">
        <GtkStackPage name="first">
            <GtkLabel />
        </GtkStackPage>
        <GtkStackPage name="second">
            <GtkLabel />
        </GtkStackPage>
    </GtkStack>
);

const getVisiblePage: Read = (stack) =>
    stack instanceof Gtk.Stack || stack instanceof Adw.ViewStack ? stack.getVisibleChildName() : null;

const CASES: CleanupCase[] = [
    {
        name: "the children of a box",
        content: (ref) => (
            <GtkBox ref={ref}>
                <GtkLabel />
            </GtkBox>
        ),
        read: (box) => box instanceof Gtk.Box && getItemCount(box.observeChildren()),
    },
    { name: "the visible page of a stack", content: renderStack, read: getVisiblePage },
    {
        name: "the visible page of a view stack",
        content: (ref) => (
            <AdwViewStack ref={ref} visibleChildName="second">
                <AdwViewStackPage name="first">
                    <GtkLabel />
                </AdwViewStackPage>
                <AdwViewStackPage name="second">
                    <GtkLabel />
                </AdwViewStackPage>
            </AdwViewStack>
        ),
        read: getVisiblePage,
    },
    {
        name: "the active toggle of a toggle group",
        content: (ref) => (
            <AdwToggleGroup ref={ref} activeName="second">
                <AdwToggle name="first" />
                <AdwToggle name="second" />
            </AdwToggleGroup>
        ),
        read: (group) => group instanceof Adw.ToggleGroup && group.getActiveName(),
    },
    {
        name: "the stack of an inline view switcher",
        content: (ref) => <AdwInlineViewSwitcher ref={ref} stack={new Adw.ViewStack()} />,
        read: (switcher) => switcher instanceof Adw.InlineViewSwitcher && switcher.getStack() !== null,
    },
    {
        name: "the columns of a column view",
        content: (ref) => (
            <GtkColumnView ref={ref}>
                <GtkColumnViewColumn title="Name" />
            </GtkColumnView>
        ),
        read: (view) => view instanceof Gtk.ColumnView && getItemCount(view.getColumns()),
    },
    {
        name: "the shortcuts of a shortcut controller",
        content: (ref) => (
            <GtkLabel
                controllers={
                    <GtkShortcutController ref={ref}>
                        <GtkShortcut />
                    </GtkShortcutController>
                }
            />
        ),
        read: (controller) => controller instanceof Gtk.ShortcutController && controller.getNItems(),
    },
    {
        name: "the widget of a controller",
        content: (ref) => <GtkLabel controllers={<GtkEventControllerKey ref={ref} />} />,
        read: (controller) => controller instanceof Gtk.EventController && controller.getWidget() !== null,
    },
    {
        name: "the items of a menu",
        content: (ref) => (
            <GtkMenuButton
                menuModel={
                    <GMenu ref={ref}>
                        <GMenuItem label="Open" />
                    </GMenu>
                }
            />
        ),
        read: getItemCount,
    },
    {
        name: "the items of a list store",
        content: (ref) => (
            <GtkDropDown
                model={
                    <GListStore ref={ref}>
                        <GtkStringObject />
                    </GListStore>
                }
            />
        ),
        read: getItemCount,
    },
    {
        name: "the actions of an action group",
        content: (ref) => (
            <GtkLabel
                actionGroups={<GSimpleActionGroup ref={ref} prefix="page" actions={<GSimpleAction name="save" />} />}
            />
        ),
        read: (group) => group instanceof Gio.SimpleActionGroup && group.hasAction("save"),
    },
    {
        name: "the CSS classes of a widget",
        content: (ref) => <GtkLabel ref={ref} cssClasses={["title-1"]} />,
        read: (label) => label instanceof Gtk.Label && label.hasCssClass("title-1"),
    },
    {
        name: "the model of a list view",
        content: (ref) => <GtkListView ref={ref} model={<GtkSingleSelection model={words} />} />,
        read: (view) => view instanceof Gtk.ListView && getItemCount(view.getModel()),
    },
    {
        name: "the selection of a drop-down",
        content: (ref) => <GtkDropDown ref={ref} model={words} selected={1} />,
        read: (dropDown) => dropDown instanceof Gtk.DropDown && dropDown.getSelected(),
    },
    {
        name: "the items of a ListView",
        content: (ref) => <ListView ref={ref} items={ITEMS} renderItem={() => <GtkLabel />} />,
        read: (view) => view instanceof Gtk.ListView && getItemCount(view.getModel()),
    },
    {
        name: "the items of a DropDown",
        content: (ref) => (
            <DropDown
                ref={ref}
                items={ITEMS}
                selectedId="Two"
                onSelectionChanged={() => {}}
                renderItem={() => <GtkLabel />}
            />
        ),
        read: (dropDown) => dropDown instanceof Gtk.DropDown && getItemCount(dropDown.getModel()),
    },
];

type PageProps = Pick<CleanupCase, "content" | "read"> & { onRead: (value: unknown) => void };

const Page = ({ content, read, onRead }: PageProps): ReactNode => {
    const ref = useRef<GObject.Object>(null);

    useEffect(() => {
        const object = ref.current;
        onRead(read(object));

        return () => {
            onRead(read(object));
        };
    }, [read, onRead]);

    return content((object) => {
        ref.current = object;
    });
};

const StackReader = ({ stack, onRead }: { stack: RefObject<Gtk.Stack | null>; onRead: (value: unknown) => void }) => {
    useEffect(() => {
        const { current } = stack;

        return () => {
            onRead(getVisiblePage(current));
        };
    }, [stack, onRead]);

    return null;
};

const Typos = ({ buffer }: { buffer: RefObject<Gtk.TextBuffer | null> }): ReactNode => {
    useEffect(() => {
        const { current } = buffer;
        current?.applyTagByName("typo", current.getStartIter(), current.getEndIter());

        return () => {
            current?.removeTagByName("typo", current.getStartIter(), current.getEndIter());
        };
    }, [buffer]);

    const tags = (
        <GtkTextTagTable>
            <GtkTextTag name="typo" background="pink" />
        </GtkTextTagTable>
    );

    return (
        <GtkTextView
            buffer={
                <GtkTextBuffer ref={buffer} tagTable={tags}>
                    Teh text
                </GtkTextBuffer>
            }
        />
    );
};

describe("the cleanup of useEffect", () => {
    it.each(CASES)("finds $name after React removed the element", async ({ content, read }) => {
        const values: unknown[] = [];

        const onRead = (value: unknown): void => {
            values.push(value);
        };

        const { rerender } = await render(
            <GtkBox>
                <Page content={content} read={read} onRead={onRead} />
            </GtkBox>,
        );
        await rerender(<GtkBox />);
        expect(values[0]).toBeTruthy();
        expect(values).toEqual([values[0], values[0]]);
    });

    it.each([
        ["window", GtkWindow],
        ["dialog", AdwDialog],
    ] as const)("finds the visible page of a stack in a removed %s", async (_, Toplevel) => {
        const onRead = vi.fn();

        const ui = (isOpen: boolean): ReactNode => (
            <AdwWindow>
                {isOpen && (
                    <Toplevel>
                        <Page content={renderStack} read={getVisiblePage} onRead={onRead} />
                    </Toplevel>
                )}
            </AdwWindow>
        );

        const { rerender } = await render(ui(true), { container: rootElement });
        await rerender(ui(false));
        expect(onRead.mock.calls).toEqual([["second"], ["second"]]);
    });

    it("finds the pages of a stack that is removed before the component with the effect", async () => {
        const stack = createRef<Gtk.Stack>();
        const onRead = vi.fn();
        const setStack = (current: GObject.Object | null): void => {
            stack.current = current instanceof Gtk.Stack ? current : stack.current;
        };

        const { rerender } = await render(
            <GtkBox>
                {renderStack(setStack)}
                <StackReader stack={stack} onRead={onRead} />
            </GtkBox>,
        );

        await rerender(<GtkBox />);
        expect(onRead.mock.calls).toEqual([["second"]]);
    });

    it("finds the pages of a removed stack in a component that stays", async () => {
        const onRead = vi.fn();
        const shown = createRef<Gtk.Stack>();

        const setStack = (current: GObject.Object | null): void => {
            shown.current = current instanceof Gtk.Stack ? current : null;
        };

        const Panel = ({ isOpen }: { isOpen: boolean }): ReactNode => {
            useEffect(() => {
                const stack = shown.current;

                return () => {
                    if (isOpen) {
                        onRead(getVisiblePage(stack));
                    }
                };
            }, [isOpen]);

            return <GtkBox>{isOpen && renderStack(setStack)}</GtkBox>;
        };

        const { rerender } = await render(<Panel isOpen />);
        await rerender(<Panel isOpen={false} />);
        expect(onRead.mock.calls).toEqual([["second"]]);
    });

    it("clears the tags of a text buffer without a warning", async () => {
        const buffer = createRef<Gtk.TextBuffer>();
        const { rerender } = await render(<Typos buffer={buffer} />);
        const criticals = await collectCriticals(() => rerender(null));
        expect(criticals).toEqual([]);
    });
});
