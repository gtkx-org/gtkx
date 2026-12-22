import { GdkDmabufTexture, GdkGLTexture, GdkMemoryTexture } from "@gtkx/jsx/gdk";
import { GdkPixbufSimpleAnimIter } from "@gtkx/jsx/gdkpixbuf";
import {
    GAppInfoMonitor,
    GDBusActionGroup,
    GDBusMenuModel,
    GDBusMethodInvocation,
    GFileEnumerator,
    GFileIOStream,
    GInetAddress,
} from "@gtkx/jsx/gio";
import { GtkBox, GtkDragIcon, GtkLabel, GtkStyleContext } from "@gtkx/jsx/gtk";
import {
    GtkSourceAnnotations,
    GtkSourceCompletionContext,
    GtkSourceGutter,
    GtkSourceGutterLines,
    GtkSourceHover,
    GtkSourceHoverContext,
    GtkSourceHoverDisplay,
} from "@gtkx/jsx/gtksource";
import { createPortal, rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { createElement, type JSX, type ReactNode } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";

const LIBRARY_CREATED = [
    GAppInfoMonitor,
    GDBusActionGroup,
    GDBusMenuModel,
    GDBusMethodInvocation,
    GFileEnumerator,
    GFileIOStream,
    GInetAddress,
    GdkDmabufTexture,
    GdkGLTexture,
    GdkMemoryTexture,
    GdkPixbufSimpleAnimIter,
    GtkStyleContext,
    GtkSourceAnnotations,
    GtkSourceCompletionContext,
    GtkSourceGutter,
    GtkSourceGutterLines,
    GtkSourceHover,
    GtkSourceHoverContext,
    GtkSourceHoverDisplay,
];

const icons: { name: string; icon: ReactNode }[] = [
    { name: "empty", icon: createElement(GtkDragIcon) },
    { name: "shown", icon: createElement(GtkDragIcon, { visible: true }) },
    { name: "with a child", icon: createElement(GtkDragIcon, null, <GtkLabel label="Dragged" />) },
];

describe("GtkDragIcon elements", () => {
    it.each(icons)("refuses one $name as a root", async ({ icon }) => {
        await expect(render(createPortal(icon, rootElement))).rejects.toThrow();
    });

    it.each(icons)("refuses one $name inside a widget", async ({ icon }) => {
        await expect(render(<GtkBox>{icon}</GtkBox>)).rejects.toThrow();
    });

    it.each(icons)("refuses one $name added on update", async ({ icon }) => {
        const { rerender } = await render(<GtkBox />);

        await expect(rerender(<GtkBox>{icon}</GtkBox>)).rejects.toThrow();
    });
});

describe("elements of objects only their library creates", () => {
    it("are not JSX elements", () => {
        type Provided =
            | "GAppInfoMonitor"
            | "GDBusActionGroup"
            | "GDBusMenuModel"
            | "GDBusMethodInvocation"
            | "GFileEnumerator"
            | "GFileIOStream"
            | "GInetAddress"
            | "GdkDmabufTexture"
            | "GdkGLTexture"
            | "GdkMemoryTexture"
            | "GdkPixbufSimpleAnimIter"
            | "GtkDragIcon"
            | "GtkSettings"
            | "GtkSourceAnnotations"
            | "GtkSourceCompletionContext"
            | "GtkSourceGutter"
            | "GtkSourceGutterLines"
            | "GtkSourceHover"
            | "GtkSourceHoverContext"
            | "GtkSourceHoverDisplay"
            | "GtkStyleContext";

        expectTypeOf<Extract<keyof JSX.IntrinsicElements, Provided>>().toBeNever();
        expectTypeOf<JSX.IntrinsicElements>().toHaveProperty("AdwStyleManager");
    });

    it.each(LIBRARY_CREATED)("refuses a %s element", async (name) => {
        await expect(render(createPortal(createElement(name), rootElement))).rejects.toThrow();
    });
});
