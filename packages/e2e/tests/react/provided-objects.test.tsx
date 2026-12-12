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
import { createPortal, rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

const icons: { name: string; icon: ReactNode }[] = [
    { name: "empty", icon: <GtkDragIcon /> },
    { name: "shown", icon: <GtkDragIcon visible /> },
    {
        name: "with a child",
        icon: (
            <GtkDragIcon>
                <GtkLabel label="Dragged" />
            </GtkDragIcon>
        ),
    },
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
    it.each([
        { name: "GAppInfoMonitor", element: <GAppInfoMonitor /> },
        { name: "GDBusActionGroup", element: <GDBusActionGroup /> },
        { name: "GDBusMenuModel", element: <GDBusMenuModel /> },
        { name: "GDBusMethodInvocation", element: <GDBusMethodInvocation /> },
        { name: "GFileEnumerator", element: <GFileEnumerator /> },
        { name: "GFileIOStream", element: <GFileIOStream /> },
        { name: "GInetAddress", element: <GInetAddress /> },
        { name: "GdkDmabufTexture", element: <GdkDmabufTexture /> },
        { name: "GdkGLTexture", element: <GdkGLTexture /> },
        { name: "GdkMemoryTexture", element: <GdkMemoryTexture /> },
        { name: "GdkPixbufSimpleAnimIter", element: <GdkPixbufSimpleAnimIter /> },
        { name: "GtkStyleContext", element: <GtkStyleContext /> },
    ])("refuses a $name element", async ({ element }) => {
        await expect(render(createPortal(element, rootElement))).rejects.toThrow();
    });
});
