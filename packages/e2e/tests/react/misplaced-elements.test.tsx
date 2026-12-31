import type {
    GtkComboBoxProps,
    GtkEmojiChooserProps,
    GtkPopoverMenuProps,
    GtkShortcutsWindowProps,
    GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import type { ReactElement, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwAboutDialog,
    AdwAboutWindow,
    AdwActionRow,
    AdwAlertDialog,
    AdwApplication,
    AdwApplicationWindow,
    AdwBreakpoint,
    AdwButtonContent,
    AdwButtonRow,
    AdwDialog,
    AdwExpanderRow,
    AdwLayout,
    AdwMessageDialog,
    AdwMultiLayoutView,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesWindow,
    AdwShortcutsDialog,
    AdwShortcutsItem,
    AdwShortcutsSection,
    AdwSplitButton,
    AdwTabPage,
    AdwTabView,
    AdwViewStack,
    AdwViewStackPage,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GPropertyAction } from "@gtkx/jsx/gio";
import {
    GtkAboutDialog,
    GtkAdjustment,
    GtkAssistant,
    GtkBox,
    GtkBoxLayout,
    GtkButton,
    GtkCalendar,
    GtkCenterBox,
    GtkComboBox,
    GtkDialog,
    GtkEmojiChooser,
    GtkFixed,
    GtkFixedLayout,
    GtkFixedLayoutChild,
    GtkFlowBox,
    GtkFlowBoxChild,
    GtkFrame,
    GtkGrid,
    GtkGridLayout,
    GtkGridLayoutChild,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkMenuButton,
    GtkMessageDialog,
    GtkNotebook,
    GtkNotebookPage,
    GtkPaned,
    GtkPopoverMenu,
    GtkShortcutsWindow,
    GtkStack,
    GtkStackPage,
    GtkTextBuffer,
    GtkTextChildAnchor,
    GtkTextView,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { GtkSourceGutterRendererPixbuf, GtkSourceView } from "@gtkx/jsx/gtksource";
import { createElementComponent, createPortal, GtkTextViewOverlayChild, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render, screen, waitFor } from "@gtkx/testing";
import { Activity, Component, createElement, createRef } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type BreakpointHost = Adw.ApplicationWindow | Adw.Dialog | Adw.Window;

type BreakpointHostTree = (
    content: ReactNode,
    breakpoints: ReactNode,
    hostRef: (host: BreakpointHost | null) => void,
) => ReactNode;

const PRESENTED_TYPES: { type: string; props: Record<string, unknown> }[] = [
    { type: "AdwDialog", props: {} },
    { type: "AdwAboutDialog", props: { applicationName: "Notes" } },
    { type: "AdwAlertDialog", props: { heading: "Saved" } },
    { type: "AdwPreferencesDialog", props: {} },
    { type: "AdwShortcutsDialog", props: {} },
    { type: "GtkWindow", props: {} },
    { type: "GtkDialog", props: {} },
    { type: "GtkAboutDialog", props: {} },
    { type: "GtkAppChooserDialog", props: { contentType: "text/plain" } },
    { type: "GtkColorChooserDialog", props: {} },
    { type: "GtkFileChooserDialog", props: {} },
    { type: "GtkFontChooserDialog", props: {} },
    { type: "GtkMessageDialog", props: {} },
    { type: "GtkPageSetupUnixDialog", props: {} },
    { type: "GtkPrintUnixDialog", props: {} },
    { type: "GtkAssistant", props: {} },
    { type: "GtkShortcutsWindow", props: {} },
    { type: "GtkApplicationWindow", props: {} },
    { type: "AdwWindow", props: {} },
    { type: "AdwAboutWindow", props: {} },
    { type: "AdwPreferencesWindow", props: {} },
    { type: "AdwMessageDialog", props: {} },
    { type: "AdwApplicationWindow", props: {} },
];

const NESTED_PLACES = [
    { place: "a child of a box", tree: (element: ReactNode) => <GtkBox>{element}</GtkBox> },
    { place: "the child prop of a frame", tree: (element: ReactNode) => <GtkFrame {...untyped({ child: element })} /> },
    {
        place: "the widget of a text anchor",
        tree: (element: ReactNode) => (
            <GtkTextView
                buffer={
                    <GtkTextBuffer>
                        Before
                        <GtkTextChildAnchor>{element}</GtkTextChildAnchor>
                        After
                    </GtkTextBuffer>
                }
            />
        ),
    },
];

const MISPLACED = [
    {
        name: "a list box row outside a list box",
        tree: () => (
            <GtkBox>
                <GtkButton label="Focused first" />
                <GtkListBoxRow>
                    <GtkLabel label="Shown" />
                </GtkListBoxRow>
            </GtkBox>
        ),
    },
    {
        name: "an action row outside a list box",
        tree: () => (
            <GtkBox>
                <GtkButton label="Focused first" />
                <AdwActionRow title="Shown" />
            </GtkBox>
        ),
    },
    {
        name: "button content with no button above it",
        tree: () => (
            <GtkBox>
                <AdwButtonContent label="Shown" />
            </GtkBox>
        ),
    },
    {
        name: "a grid layout child in a box, whose layout manager makes none",
        tree: () => (
            <GtkBox>
                <GtkGridLayoutChild column={1}>
                    <GtkLabel label="Shown" />
                </GtkGridLayoutChild>
            </GtkBox>
        ),
    },
    {
        name: "a grid layout child in a fixed, whose layout manager makes others",
        tree: () => (
            <GtkFixed>
                <GtkGridLayoutChild column={1}>
                    <GtkLabel label="Shown" />
                </GtkGridLayoutChild>
            </GtkFixed>
        ),
    },
    {
        name: "a grid layout child in a window, which has no layout manager",
        tree: () =>
            createPortal(
                <GtkWindow>
                    <GtkGridLayoutChild column={1}>
                        <GtkLabel label="Shown" />
                    </GtkGridLayoutChild>
                </GtkWindow>,
                rootElement,
            ),
    },
    {
        name: "an overlay child of a text view in a box",
        tree: () => (
            <GtkBox>
                <GtkTextViewOverlayChild position={() => ({ x: 0, y: 0 })}>
                    <GtkLabel label="Shown" />
                </GtkTextViewOverlayChild>
            </GtkBox>
        ),
    },
    {
        name: "a stack page in a box",
        tree: () => (
            <GtkBox>
                <GtkStackPage title="Title" name="name">
                    <GtkLabel label="Shown" />
                </GtkStackPage>
            </GtkBox>
        ),
    },
    {
        name: "a stack page as the start child of a paned",
        tree: () => (
            <GtkPaned
                startChild={
                    <GtkStackPage title="Title" name="name">
                        <GtkLabel label="Shown" />
                    </GtkStackPage>
                }
            />
        ),
    },
    {
        name: "a stack page in a view stack",
        tree: () => (
            <AdwViewStack>
                <GtkStackPage title="Title" name="name">
                    <GtkLabel label="Shown" />
                </GtkStackPage>
            </AdwViewStack>
        ),
    },
    {
        name: "a notebook page in a box",
        tree: () => (
            <GtkBox>
                <GtkNotebookPage tabLabel="Title">
                    <GtkLabel label="Shown" />
                </GtkNotebookPage>
            </GtkBox>
        ),
    },
    {
        name: "a view stack page in a box",
        tree: () => (
            <GtkBox>
                <AdwViewStackPage title="Title" name="name">
                    <GtkLabel label="Shown" />
                </AdwViewStackPage>
            </GtkBox>
        ),
    },
    {
        name: "a tab page in a box",
        tree: () => (
            <GtkBox>
                <AdwTabPage title="Title">
                    <GtkLabel label="Shown" />
                </AdwTabPage>
            </GtkBox>
        ),
    },
    {
        name: "a layout in a box",
        tree: () => (
            <GtkBox>
                <AdwLayout name="name">
                    <GtkLabel label="Shown" />
                </AdwLayout>
            </GtkBox>
        ),
    },
    {
        name: "a label in a shortcuts dialog",
        tree: () => (
            <AdwShortcutsDialog>
                <AdwShortcutsSection title="Editing">
                    <AdwShortcutsItem title="Copy selection" accelerator="<Control>c" />
                </AdwShortcutsSection>
                <GtkLabel label="Shown" />
            </AdwShortcutsDialog>
        ),
    },
    {
        name: "a label in a preferences dialog",
        tree: () => (
            <AdwPreferencesDialog>
                <AdwPreferencesPage title="Page">
                    <AdwPreferencesGroup title="Group" />
                </AdwPreferencesPage>
                <GtkLabel label="Shown" />
            </AdwPreferencesDialog>
        ),
    },
    {
        name: "a label in an about dialog",
        tree: () => (
            <AdwAboutDialog applicationName="Notes">
                <GtkLabel label="Shown" />
            </AdwAboutDialog>
        ),
    },
    {
        name: "a label in a preferences window",
        tree: () =>
            createPortal(
                <AdwPreferencesWindow>
                    <GtkLabel label="Shown" />
                </AdwPreferencesWindow>,
                rootElement,
            ),
    },
    {
        name: "a label in an about window",
        tree: () =>
            createPortal(
                <AdwAboutWindow applicationName="Notes">
                    <GtkLabel label="Shown" />
                </AdwAboutWindow>,
                rootElement,
            ),
    },
    {
        name: "a label in a GTK about dialog",
        tree: () =>
            createPortal(
                <GtkAboutDialog programName="Notes">
                    <GtkLabel label="Shown" />
                </GtkAboutDialog>,
                rootElement,
            ),
    },
    {
        name: "a label in a message dialog",
        tree: () =>
            createPortal(
                <GtkMessageDialog text="Saved">
                    <GtkLabel label="Shown" />
                </GtkMessageDialog>,
                rootElement,
            ),
    },
    {
        name: "a label as the child prop of a preferences dialog",
        tree: () => (
            <AdwPreferencesDialog {...untyped({ child: <GtkLabel label="Shown" /> })}>
                <AdwPreferencesPage title="Page">
                    <AdwPreferencesGroup title="Group" />
                </AdwPreferencesPage>
            </AdwPreferencesDialog>
        ),
    },
    {
        name: "a label widget as the child prop of an about dialog",
        tree: () => (
            <AdwAboutDialog applicationName="Notes" {...untyped({ child: new Gtk.Label({ label: "Shown" }) })} />
        ),
    },
    {
        name: "a label as the content prop of a preferences window",
        tree: () =>
            createPortal(<AdwPreferencesWindow {...untyped({ content: <GtkLabel label="Shown" /> })} />, rootElement),
    },
    {
        name: "a label as the child prop of a GTK about dialog",
        tree: () =>
            createPortal(
                <GtkAboutDialog programName="Notes" {...untyped({ child: <GtkLabel label="Shown" /> })} />,
                rootElement,
            ),
    },
    {
        name: "a label as the child prop of an assistant",
        tree: () => createPortal(<GtkAssistant {...untyped({ child: <GtkLabel label="Shown" /> })} />, rootElement),
    },
    {
        name: "a label as the child prop of an alert dialog",
        tree: () => <AdwAlertDialog heading="Save?" {...untyped({ child: <GtkLabel label="Shown" /> })} />,
    },
    {
        name: "a label as the child prop of an action row",
        tree: () => (
            <GtkListBox>
                <AdwActionRow title="Row" {...untyped({ child: <GtkLabel label="Shown" /> })} />
            </GtkListBox>
        ),
    },
];

const REFUSING_PARENTS = [
    { name: "a paned", wrap: (children: ReactNode) => <GtkPaned>{children}</GtkPaned> },
    { name: "a center box", wrap: (children: ReactNode) => <GtkCenterBox>{children}</GtkCenterBox> },
    { name: "a calendar", wrap: (children: ReactNode) => <GtkCalendar>{children}</GtkCalendar> },
    {
        name: "a button row",
        wrap: (children: ReactNode) => (
            <GtkListBox>
                <AdwButtonRow title="Row">{children}</AdwButtonRow>
            </GtkListBox>
        ),
    },
];

const RegisteredPanel = registerClass(class extends Gtk.Widget {}, { typeName: "GtkxRefusingPanel" });
const RegisteredPanelElement = createElementComponent<GtkWidgetProps<Gtk.Widget>>("GtkxRefusingPanel", RegisteredPanel);

const SHORTCUTS_LEVELS = [
    {
        name: "a shortcuts dialog",
        wrap: (children: ReactNode) => <AdwShortcutsDialog>{children}</AdwShortcutsDialog>,
        child: (title: string) => (
            <AdwShortcutsSection key={title} title={title}>
                <AdwShortcutsItem title={`${title} item`} accelerator="<Control>c" />
            </AdwShortcutsSection>
        ),
    },
    {
        name: "a shortcuts section",
        wrap: (children: ReactNode) => (
            <AdwShortcutsDialog>
                <AdwShortcutsSection title="Editing">{children}</AdwShortcutsSection>
            </AdwShortcutsDialog>
        ),
        child: (title: string) => <AdwShortcutsItem key={title} title={title} accelerator="<Control>c" />,
    },
];

const BREAKPOINT_HOSTS: { name: string; tree: BreakpointHostTree }[] = [
    {
        name: "a window",
        tree: (content, breakpoints, hostRef) =>
            createPortal(
                <AdwWindow ref={hostRef} breakpoints={breakpoints}>
                    {content}
                </AdwWindow>,
                rootElement,
            ),
    },
    {
        name: "a dialog",
        tree: (content, breakpoints, hostRef) => (
            <AdwDialog ref={hostRef} contentWidth={300} contentHeight={200} breakpoints={breakpoints}>
                {content}
            </AdwDialog>
        ),
    },
    {
        name: "an application window",
        tree: (content, breakpoints, hostRef) =>
            createPortal(
                <AdwApplication flags={Gio.ApplicationFlags.NON_UNIQUE}>
                    <AdwApplicationWindow ref={hostRef} breakpoints={breakpoints}>
                        {content}
                    </AdwApplicationWindow>
                </AdwApplication>,
                rootElement,
            ),
    },
];

const untyped = (props: Record<string, unknown>): Record<string, unknown> => props;

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

const focusEveryWidget = (): void => {
    for (const window of Gtk.Window.listToplevels()) {
        if (window instanceof Gtk.Window) {
            window.childFocus(Gtk.DirectionType.TAB_FORWARD);
        }
    }
};

class Boundary extends Component<{ children: ReactNode; fallback?: string }, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? <GtkLabel label={this.props.fallback ?? "Recovered"} /> : this.props.children;
    }
}

describe("an element that refuses its children", () => {
    it.each(REFUSING_PARENTS)("refuses two children of $name without a warning", async ({ wrap }) => {
        const stderr = observeStderr();

        await render(
            <Boundary>
                {wrap(
                    <>
                        <GtkLabel label="First" />
                        <GtkLabel label="Second" />
                    </>,
                )}
            </Boundary>,
            { onCaughtError: () => undefined },
        );

        expect(screen.getByText("Recovered")).toBeVisible();
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe("a widget its library supports only in certain parents", () => {
    it("refuses a flow box child outside a flow box", async () => {
        await expect(
            render(
                <GtkBox>
                    <GtkFlowBoxChild />
                </GtkBox>,
            ),
        ).rejects.toThrow();
    });

    it("reaches the error boundary in a registered widget that mounts with it", async () => {
        await render(
            <RegisteredPanelElement layoutManager={<GtkBoxLayout />}>
                <Boundary>
                    <GtkFlowBoxChild />
                </Boundary>
                <GtkLabel label="Kept" />
            </RegisteredPanelElement>,
        );

        expect(screen.getByText("Recovered")).toBeVisible();
        expect(screen.getByText("Kept")).toBeVisible();
    });

    it("accepts a flow box child and a plain child without a critical", async () => {
        const criticals = await collectCriticals(async () => {
            await render(
                <GtkFlowBox>
                    <GtkLabel label="Plain child" />
                    <GtkFlowBoxChild />
                </GtkFlowBox>,
            );

            focusEveryWidget();
        });

        expect(criticals).toEqual([]);
        expect(screen.getByText("Plain child")).toBeVisible();
    });
});

describe("a widget its library shows only when it presents it, rendered by its type name", () => {
    it.each(
        PRESENTED_TYPES.flatMap(({ type, props }) =>
            NESTED_PLACES.map(({ place, tree }) => ({
                name: `${type} as ${place}`,
                tree: () => tree(createElement(type, props)),
            })),
        ),
    )("refuses $name without a critical", async ({ tree }) => {
        const criticals = await collectCriticals(async () => {
            await expect(render(tree())).rejects.toThrow();
        });

        expect(criticals).toEqual([]);
    });

    it("sets a window type name given to a prop that takes a window", async () => {
        const ref = createRef<Gtk.Window>();

        await render(
            <GtkWindow ref={ref} {...untyped({ transientFor: createElement("GtkWindow", { title: "Parent" }) })} />,
        );

        expect(ref.current?.getTransientFor()?.getTitle()).toBe("Parent");
    });

    it("sets a window type name given to a prop that takes any object", async () => {
        const ref = createRef<Gio.PropertyAction>();

        await render(
            <GtkBox>
                {createPortal(
                    <GPropertyAction
                        ref={ref}
                        name="title"
                        propertyName="title"
                        object={createElement("GtkWindow", { title: "Held" })}
                    />,
                    rootElement,
                )}
            </GtkBox>,
        );

        expect(ref.current?.getState()?.getString()[0]).toBe("Held");
    });
});

describe("a widget that builds its own content", () => {
    it.each([
        {
            name: "an emoji chooser given children",
            tree: () => <GtkEmojiChooser {...untyped({ children: <GtkLabel /> })} />,
        },
        {
            name: "an emoji chooser given a child prop",
            tree: () => <GtkEmojiChooser {...untyped({ child: <GtkLabel /> })} />,
        },
        {
            name: "a popover menu given children",
            tree: () => <GtkPopoverMenu {...untyped({ children: <GtkLabel /> })} />,
        },
        {
            name: "a popover menu given a child prop",
            tree: () => <GtkPopoverMenu {...untyped({ child: <GtkLabel /> })} />,
        },
        {
            name: "a combo box given a child prop",
            tree: () => <GtkComboBox {...untyped({ child: <GtkLabel /> })} />,
        },
        {
            name: "a combo box given a widget as its child prop",
            tree: () => <GtkComboBox {...untyped({ child: new Gtk.Label() })} />,
        },
    ])("refuses $name", async ({ tree }) => {
        await expect(render(<GtkBox>{tree()}</GtkBox>)).rejects.toThrow();
    });

    it.each([
        { name: "a shortcuts window given a child other than a section", props: { children: <GtkLabel /> } },
        { name: "a shortcuts window given a child prop", props: { child: <GtkLabel /> } },
        { name: "a shortcuts window given a titlebar", props: { titlebar: <GtkLabel /> } },
    ])("refuses $name", async ({ props }) => {
        await expect(render(<GtkShortcutsWindow {...untyped(props)} />, { container: rootElement })).rejects.toThrow();
    });

    it("leaves children out of its props", () => {
        expectTypeOf<GtkEmojiChooserProps>().not.toHaveProperty("children");
        expectTypeOf<GtkPopoverMenuProps>().not.toHaveProperty("children");
    });

    it("leaves the child out of a combo box's props", () => {
        expectTypeOf<GtkComboBoxProps>().not.toHaveProperty("child");
    });

    it("leaves the titlebar out of a shortcuts window's props", () => {
        expectTypeOf<GtkShortcutsWindowProps>().not.toHaveProperty("titlebar");
    });
});

describe("a refused element added to a mounted tree", () => {
    it.each([
        { name: "a flow box child outside a flow box", element: () => <GtkFlowBoxChild /> },
        {
            name: "a dialog by its type name",
            element: () => createElement("AdwAboutDialog", { applicationName: "Notes" }),
        },
        { name: "a window by its type name", element: () => createElement("GtkWindow") },
        {
            name: "a child of an emoji chooser",
            element: () => <GtkEmojiChooser {...untyped({ children: <GtkLabel /> })} />,
        },
    ])("reaches the nearest error boundary as $name and leaves the rest of the tree usable", async ({ element }) => {
        const app = (isShown: boolean) => (
            <GtkBox>
                <GtkLabel label="Kept" />
                <Boundary>{isShown ? element() : null}</Boundary>
            </GtkBox>
        );

        const { rerender } = await render(app(false));
        await rerender(app(true));
        focusEveryWidget();
        await rerender(app(false));
        expect(screen.getByText("Recovered")).toBeVisible();
        expect(screen.getByText("Kept")).toBeVisible();
    });
});

describe("an error boundary inside a container", () => {
    const refused = [
        { name: "text in a box", tree: (content: ReactElement) => <GtkBox>{content}</GtkBox>, broken: "text" },
        {
            name: "text in an element-valued prop",
            tree: (content: ReactElement) => <GtkFrame labelWidget={content} />,
            broken: "text",
        },
        {
            name: "text in a stack page",
            tree: (content: ReactElement) => (
                <GtkStack>
                    <GtkStackPage>{content}</GtkStackPage>
                </GtkStack>
            ),
            broken: "text",
        },
        {
            name: "an adjustment in a box",
            tree: (content: ReactElement) => <GtkBox>{content}</GtkBox>,
            broken: <GtkAdjustment />,
        },
        {
            name: "an adjustment in an element-valued prop",
            tree: (content: ReactElement) => <GtkFrame labelWidget={content} />,
            broken: <GtkAdjustment />,
        },
        {
            name: "an adjustment in a stack page",
            tree: (content: ReactElement) => (
                <GtkStack>
                    <GtkStackPage>{content}</GtkStackPage>
                </GtkStack>
            ),
            broken: <GtkAdjustment />,
        },
        {
            name: "a flow box child in a box",
            tree: (content: ReactElement) => <GtkBox>{content}</GtkBox>,
            broken: <GtkFlowBoxChild />,
        },
        {
            name: "a window by its type name in a text child anchor",
            tree: (content: ReactElement) => (
                <GtkTextView
                    buffer={
                        <GtkTextBuffer>
                            <GtkTextChildAnchor>{content}</GtkTextChildAnchor>
                        </GtkTextBuffer>
                    }
                />
            ),
            broken: createElement("GtkWindow"),
        },
    ];

    const outside = (content: ReactNode): ReactNode => (
        <Boundary fallback="Outside">
            <GtkBox>
                <GtkLabel label="Kept" />
                {content}
            </GtkBox>
        </Boundary>
    );

    const inside = (broken: ReactNode): ReactElement => <Boundary>{broken}</Boundary>;

    const expectRecoveredInside = (): void => {
        expect(screen.getByText("Recovered")).toBeVisible();
        expect(screen.getByText("Kept")).toBeVisible();
    };

    it.each(refused)("catches $name in the first render", async ({ tree, broken }) => {
        const criticals = await collectCriticals(async () => {
            await render(outside(tree(inside(broken))));
        });

        expectRecoveredInside();
        expect(criticals).toEqual([]);
    });

    it.each(refused)("catches $name in a container an update adds", async ({ tree, broken }) => {
        const { rerender } = await render(outside(null));
        await rerender(outside(tree(inside(broken))));
        expectRecoveredInside();
    });

    it.each(refused)("catches $name an update adds together with it", async ({ tree, broken }) => {
        const { rerender } = await render(outside(tree(<>{null}</>)));
        await rerender(outside(tree(<>{inside(broken)}</>)));
        expectRecoveredInside();
    });

    it.each(refused)("catches $name in a hidden container once it is revealed", async ({ tree, broken }) => {
        const activity = (mode: "hidden" | "visible") =>
            outside(<Activity mode={mode}>{tree(<>{broken}</>)}</Activity>);

        const { rerender } = await render(activity("hidden"));
        expect(screen.getByText("Kept")).toBeVisible();
        await rerender(activity("visible"));
        expect(screen.getByText("Outside")).toBeVisible();
    });

    it("catches an adjustment an update adds to a hidden container once it is revealed", async () => {
        const activity = (mode: "hidden" | "visible", child: ReactNode) =>
            outside(
                <Activity mode={mode}>
                    <GtkBox>{child}</GtkBox>
                </Activity>,
            );

        const { rerender } = await render(activity("hidden", null));
        await rerender(activity("hidden", <GtkAdjustment />));
        await rerender(activity("visible", <GtkAdjustment />));
        expect(screen.getByText("Outside")).toBeVisible();
    });

    it("catches an adjustment an update passes in an element-valued prop", async () => {
        const frame = (label: ReactElement | null) => outside(<GtkFrame labelWidget={label} />);
        const { rerender } = await render(frame(null));
        await rerender(frame(inside(<GtkAdjustment />)));
        expectRecoveredInside();
    });

    it("catches an adjustment in a stack page an update adds", async () => {
        const stack = (page: ReactNode) => outside(<GtkStack>{page}</GtkStack>);
        const { rerender } = await render(stack(null));
        await rerender(stack(<GtkStackPage>{inside(<GtkAdjustment />)}</GtkStackPage>));
        expectRecoveredInside();
    });

    it("catches a flow box child an update adds before a row of a preferences group", async () => {
        const group = (child: ReactNode) =>
            outside(
                <AdwPreferencesGroup>
                    {child}
                    <AdwActionRow title="Row" />
                </AdwPreferencesGroup>,
            );

        const { rerender } = await render(group(null));
        await rerender(group(inside(<GtkFlowBoxChild />)));
        expectRecoveredInside();
    });

    it("catches a wrong prop of a page element in the first render", async () => {
        const wrongTitle: object = { title: 1 };

        await render(
            outside(
                <GtkStack>
                    {inside(
                        <GtkStackPage {...wrongTitle}>
                            <GtkLabel label="Page" />
                        </GtkStackPage>,
                    )}
                </GtkStack>,
            ),
        );

        expectRecoveredInside();
    });

    it("places the siblings of a refused element in an element-valued prop", async () => {
        const suffix = (
            <>
                <GtkLabel label="First" />
                <Boundary>
                    <GtkAdjustment />
                </Boundary>
                <GtkLabel label="Last" />
            </>
        );

        await render(
            <GtkListBox>
                <AdwActionRow title="Row" suffix={suffix} />
            </GtkListBox>,
        );

        expect(screen.getByText("First")).toBeVisible();
        expect(screen.getByText("Recovered")).toBeVisible();
        expect(screen.getByText("Last")).toBeVisible();
    });

    it("leaves a misplaced page element that holds it to an outer boundary", async () => {
        await render(
            outside(
                <GtkBox>
                    <GtkStackPage title="Title" name="name">
                        {inside(<GtkLabel label="Shown" />)}
                    </GtkStackPage>
                </GtkBox>,
            ),
        );

        expect(screen.getByText(future.v3ChildPlacementErrors ? "Outside" : "Shown")).toBeVisible();
    });
});

const UNSUPPORTED_SHORTCUTS_CHANGES = SHORTCUTS_LEVELS.flatMap(({ name, wrap, child }) => [
    {
        name: `removing a child of ${name}`,
        before: () => wrap([child("Shown"), child("Removed")]),
        after: () => wrap([child("Shown")]),
    },
    {
        name: `moving a child of ${name}`,
        before: () => wrap([child("Shown"), child("Moved")]),
        after: () => wrap([child("Moved"), child("Shown")]),
    },
    {
        name: `adding a child before another in ${name}`,
        before: () => wrap([child("Shown")]),
        after: () => wrap([child("Added"), child("Shown")]),
    },
]);

describe("an element whose library supports the place it is given", () => {
    it.each([
        {
            name: "rows in a preferences group",
            tree: () => (
                <AdwPreferencesGroup>
                    <AdwActionRow title="Shown" />
                    <GtkListBoxRow />
                </AdwPreferencesGroup>
            ),
        },
        {
            name: "rows in an expander row",
            tree: () => (
                <GtkListBox>
                    <AdwExpanderRow title="Expander" expanded>
                        <AdwActionRow title="Shown" />
                        <GtkListBoxRow />
                    </AdwExpanderRow>
                </GtkListBox>
            ),
        },
        {
            name: "a list box row and a plain child in a list box",
            tree: () => (
                <GtkListBox>
                    <GtkLabel label="Shown" />
                    <GtkListBoxRow />
                </GtkListBox>
            ),
        },
        {
            name: "button content in a button",
            tree: () => (
                <GtkButton>
                    <AdwButtonContent label="Shown" />
                </GtkButton>
            ),
        },
        {
            name: "button content in a menu button",
            tree: () => (
                <GtkMenuButton>
                    <AdwButtonContent label="Shown" />
                </GtkMenuButton>
            ),
        },
        {
            name: "button content in a split button",
            tree: () => (
                <AdwSplitButton>
                    <AdwButtonContent label="Shown" />
                </AdwSplitButton>
            ),
        },
        {
            name: "button content in a box inside a button",
            tree: () => (
                <GtkButton>
                    <GtkBox>
                        <AdwButtonContent label="Shown" />
                        <GtkLabel label="Beside" />
                    </GtkBox>
                </GtkButton>
            ),
        },
        {
            name: "a grid layout child in a grid",
            tree: () => (
                <GtkGrid>
                    <GtkGridLayoutChild column={1}>
                        <GtkLabel label="Shown" />
                    </GtkGridLayoutChild>
                </GtkGrid>
            ),
        },
        {
            name: "a stack page in a stack",
            tree: () => (
                <GtkStack>
                    <GtkStackPage title="Title" name="name">
                        <GtkLabel label="Shown" />
                    </GtkStackPage>
                </GtkStack>
            ),
        },
        {
            name: "a notebook page in a notebook",
            tree: () => (
                <GtkNotebook>
                    <GtkNotebookPage tabLabel="Title">
                        <GtkLabel label="Shown" />
                    </GtkNotebookPage>
                </GtkNotebook>
            ),
        },
        {
            name: "a view stack page in a view stack",
            tree: () => (
                <AdwViewStack>
                    <AdwViewStackPage title="Title" name="name">
                        <GtkLabel label="Shown" />
                    </AdwViewStackPage>
                </AdwViewStack>
            ),
        },
        {
            name: "a tab page in a tab view",
            tree: () => (
                <AdwTabView>
                    <AdwTabPage title="Title">
                        <GtkLabel label="Shown" />
                    </AdwTabPage>
                </AdwTabView>
            ),
        },
        {
            name: "sections and items in a shortcuts dialog",
            tree: () => (
                <AdwShortcutsDialog>
                    <AdwShortcutsSection title="Editing">
                        <AdwShortcutsItem title="Shown" accelerator="<Control>c" />
                        <AdwShortcutsItem title="Paste" accelerator="<Control>v" />
                    </AdwShortcutsSection>
                    <AdwShortcutsSection title="Help">
                        <AdwShortcutsItem title="Open help" accelerator="F1" />
                    </AdwShortcutsSection>
                </AdwShortcutsDialog>
            ),
        },
        {
            name: "a label as the child of a dialog",
            tree: () =>
                createPortal(
                    <GtkDialog title="Notes">
                        <GtkLabel label="Shown" />
                    </GtkDialog>,
                    rootElement,
                ),
        },
        {
            name: "a label as the extra child of a message dialog",
            tree: () =>
                createPortal(
                    <AdwMessageDialog heading="Save?">
                        <GtkLabel label="Shown" />
                    </AdwMessageDialog>,
                    rootElement,
                ),
        },
        {
            name: "a layout in the layouts of a multi-layout view",
            tree: () => (
                <AdwMultiLayoutView>
                    <AdwLayout name="name">
                        <GtkLabel label="Shown" />
                    </AdwLayout>
                </AdwMultiLayoutView>
            ),
        },
    ])("renders $name without a critical or a warning", async ({ tree }) => {
        const stderr = observeStderr();

        const criticals = await collectCriticals(async () => {
            await render(tree());
            focusEveryWidget();
        });

        expect(criticals).toEqual([]);
        expect(stderr).not.toHaveBeenCalled();
        expect(screen.getAllByText("Shown").length).toBeGreaterThan(0);
    });

    it("follows a layout manager that changes together with its layout child elements", async () => {
        const gridCell = createRef<Gtk.GridLayoutChild>();
        const fixedCell = createRef<Gtk.FixedLayoutChild>();

        const app = (isGrid: boolean) => (
            <GtkBox layoutManager={isGrid ? <GtkGridLayout /> : <GtkFixedLayout />}>
                {isGrid ? (
                    <GtkGridLayoutChild key="grid" ref={gridCell} column={2}>
                        <GtkLabel label="Cell" />
                    </GtkGridLayoutChild>
                ) : (
                    <GtkFixedLayoutChild key="fixed" ref={fixedCell}>
                        <GtkLabel label="Cell" />
                    </GtkFixedLayoutChild>
                )}
            </GtkBox>
        );

        const { rerender } = await render(app(true));
        await rerender(app(false));
        expect(fixedCell.current).toBeInstanceOf(Gtk.FixedLayoutChild);
        await rerender(app(true));
        expect(gridCell.current).toHaveObjectProperty("column", 2);
    });

    it.each(SHORTCUTS_LEVELS)(
        "adds a child after the others in $name and removes it with its parent",
        async ({ wrap, child }) => {
            const stderr = observeStderr();

            const app = (count: number) => (
                <GtkBox>
                    <GtkLabel label="Kept" />
                    {count > 0 && wrap([child("First"), count > 1 && child("Shown")])}
                </GtkBox>
            );

            const { rerender } = await render(app(1));
            await rerender(app(2));
            expect(await screen.findByText("Shown")).toBeVisible();
            await rerender(app(0));
            expect(stderr).not.toHaveBeenCalled();
        },
    );

    it.each(BREAKPOINT_HOSTS)("unapplies a breakpoint removed from $name", async ({ tree }) => {
        const host = createRef<BreakpointHost>();
        const label = createRef<Gtk.Label>();
        const breakpoint = createRef<Adw.Breakpoint>();

        const app = (condition: string | null) =>
            tree(
                <GtkLabel ref={label} label="Wide" />,
                condition !== null && (
                    <AdwBreakpoint ref={breakpoint} condition={Adw.BreakpointCondition.parse(condition)} />
                ),
                (instance) => {
                    host.current = instance;
                },
            );

        const { rerender } = await render(app("max-width: 1px"));

        if (label.current === null) {
            throw new Error("The label did not mount");
        }

        breakpoint.current?.addSetter(label.current, "label", "Narrow");
        await rerender(app("max-width: 100000px"));

        await waitFor(() => {
            expect(label.current).toHaveObjectProperty("label", "Narrow");
        });

        await rerender(app(null));

        await waitFor(() => {
            expect(label.current).toHaveObjectProperty("label", "Wide");
        });

        expect(host.current?.getCurrentBreakpoint()).toBeNull();
    });
});

describe.skipIf(future.v3ChildPlacementErrors)(
    "an element whose library does not support the place it is given",
    () => {
        it.each(MISPLACED)("renders $name with a warning", async ({ tree }) => {
            const stderr = observeStderr();
            await render(tree());
            expect(screen.getByText("Shown")).toBeVisible();
            expect(stderr).toHaveBeenCalled();
        });

        it.each(UNSUPPORTED_SHORTCUTS_CHANGES)("renders after $name, with a warning", async ({ before, after }) => {
            const stderr = observeStderr();
            const { rerender } = await render(before());
            await rerender(after());
            expect(await screen.findByText("Shown")).toBeVisible();
            expect(stderr).toHaveBeenCalled();
        });

        it("shows a gutter renderer over the text of a source view with a warning", async () => {
            const stderr = observeStderr();
            await render(<GtkSourceView overlay={<GtkSourceGutterRendererPixbuf iconName="list-add-symbolic" />} />);
            expect(stderr).toHaveBeenCalled();
        });

        it("renders the child of a stack page in a box and gives the page element no page", async () => {
            const page = createRef<Gtk.StackPage>();

            await render(
                <GtkBox>
                    <GtkStackPage ref={page} title="Title" name="name">
                        <GtkLabel label="Shown" />
                    </GtkStackPage>
                </GtkBox>,
            );

            expect(screen.getByText("Shown")).toBeVisible();
            expect(page.current).toBeNull();
        });
    },
);

describe.runIf(future.v3ChildPlacementErrors)(
    "an element whose library does not support the place it is given (future.v3ChildPlacementErrors)",
    () => {
        it.each(MISPLACED)("refuses $name", async ({ tree }) => {
            await expect(render(tree())).rejects.toThrow();
        });

        it("refuses a gutter renderer over the text of a source view", async () => {
            await expect(
                render(<GtkSourceView overlay={<GtkSourceGutterRendererPixbuf iconName="list-add-symbolic" />} />),
            ).rejects.toThrow();
        });

        it.each(MISPLACED)("reaches the nearest error boundary as $name added to a mounted tree", async ({ tree }) => {
            const app = (isShown: boolean) => (
                <GtkBox>
                    <GtkLabel label="Kept" />
                    <Boundary>{isShown ? tree() : null}</Boundary>
                </GtkBox>
            );

            const { rerender } = await render(app(false));
            await rerender(app(true));
            await rerender(app(false));
            expect(screen.getByText("Recovered")).toBeVisible();
            expect(screen.getByText("Kept")).toBeVisible();
        });

        it.each(UNSUPPORTED_SHORTCUTS_CHANGES)("refuses $name", async ({ before, after }) => {
            const { rerender } = await render(before());
            await expect(rerender(after())).rejects.toThrow();
        });
    },
);
