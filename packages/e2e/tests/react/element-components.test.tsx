import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow, AdwBottomSheet, AdwToggleGroup } from "@gtkx/jsx/adw";
import { GMenu, GMenuItem } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkCallbackAction,
    GtkConstraintLayout,
    GtkCustomLayout,
    GtkMediaFile,
    GtkMenuButton,
    GtkShortcutTrigger,
    GtkSizeGroup,
    GtkStack,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { createElementComponent, GtkTextViewOverlayChild } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render, waitFor } from "@gtkx/testing";
import { Component, createElement, type ElementType, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { createAppIdFactory } from "../helpers/unique-name.js";

const RegisteredListBox = registerClass(class extends Gtk.ListBox {}, { typeName: "GtkxNamedListBox" });
const RegisteredWindow = registerClass(class extends Gtk.Window {}, { typeName: "GtkxNamedWindow" });

const nextAppId = createAppIdFactory("com.gtkx.test.elementcomponents");

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? null : this.props.children;
    }
}

const Broken = (): ReactNode => {
    throw new Error("Broken");
};

/** The components and host elements that React reports from a component inside the element up to the root. */
const reportedAncestors = async (element: ElementType): Promise<string[]> => {
    const stacks: string[] = [];
    await render(
        <AdwApplication applicationId={nextAppId()}>
            <AdwApplicationWindow />
            <Boundary>{createElement(element, null, <Broken />)}</Boundary>
        </AdwApplication>,
        {
            onCaughtError: (_error, { componentStack }) => {
                stacks.push(componentStack ?? "");
            },
        },
    );
    await waitFor(() => {
        expect(stacks).toHaveLength(1);
    });

    return stacks.flatMap((stack) => stack.trim().split("\n"));
};

describe("the component of an element that does more than its GObject", () => {
    it.each(
        Object.entries({
            AdwApplication,
            AdwApplicationWindow,
            AdwBottomSheet,
            AdwToggleGroup,
            GMenu,
            GMenuItem,
            GtkCallbackAction,
            GtkConstraintLayout,
            GtkCustomLayout,
            GtkMediaFile,
            GtkMenuButton,
            GtkShortcutTrigger,
            GtkSizeGroup,
            GtkStack,
            GtkWindow,
            "a registered list box": createElementComponent("GtkxNamedListBox", RegisteredListBox),
            "a registered window": createElementComponent("GtkxNamedWindow", RegisteredWindow),
        }),
    )("is the only one that %s renders", async (_name, element) => {
        expect(await reportedAncestors(element as ElementType)).toHaveLength(
            (await reportedAncestors(GtkBox as ElementType)).length,
        );
    });
});

it("names the overlay child of a text view after its element", () => {
    expect(GtkTextViewOverlayChild).toHaveProperty("displayName", "GtkTextViewOverlayChild");
});
