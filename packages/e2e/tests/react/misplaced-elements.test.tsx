import type {
    GtkComboBoxProps,
    GtkEmojiChooserProps,
    GtkPopoverMenuProps,
    GtkShortcutsWindowProps,
} from "@gtkx/jsx/gtk";
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwActionRow } from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkButton,
    GtkComboBox,
    GtkEmojiChooser,
    GtkFlowBox,
    GtkFlowBoxChild,
    GtkLabel,
    GtkListBoxRow,
    GtkPopoverMenu,
    GtkShortcutsWindow,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render, screen } from "@gtkx/testing";
import { Component } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import { collectCriticals } from "../helpers/criticals.js";

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? <GtkLabel label="Recovered" /> : this.props.children;
    }
}

const untyped = (props: Record<string, unknown>): Record<string, unknown> => props;

const focusEveryWidget = (): void => {
    for (const window of Gtk.Window.listToplevels()) {
        if (window instanceof Gtk.Window) {
            window.childFocus(Gtk.DirectionType.TAB_FORWARD);
        }
    }
};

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

    it("renders a list box row and an action row in a box", async () => {
        await render(
            <GtkBox>
                <GtkButton label="Focused first" />
                <GtkListBoxRow>
                    <GtkLabel label="Plain row" />
                </GtkListBoxRow>
                <AdwActionRow title="Action row" />
            </GtkBox>,
        );

        expect(screen.getByText("Plain row")).toBeVisible();
        expect(screen.getByText("Action row")).toBeVisible();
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
