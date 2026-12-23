import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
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
import { registerClass } from "@gtkx/runtime";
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
            | "GtkStyleContext";

        expectTypeOf<Extract<keyof JSX.IntrinsicElements, Provided>>().toBeNever();
        expectTypeOf<JSX.IntrinsicElements>().toHaveProperty("AdwStyleManager");
    });

    it.each(LIBRARY_CREATED)("refuses a %s element", async (name) => {
        await expect(render(createPortal(createElement(name), rootElement))).rejects.toThrow();
    });
});

describe("constructors of objects that crash the process when they are used", () => {
    it("throw for a class that only its library's functions create", () => {
        const context = new Gtk.Label().createPangoContext();
        // @ts-expect-error Pango.Layout is abstract
        const Layout: new (context: Pango.Context) => object = Pango.Layout;

        expect(() => new Layout(context)).toThrow(Error);
        expect(Pango.Layout.new(context).getLineCount()).toBe(1);
    });

    it("throw for a class that only its subclasses implement", () => {
        const Subclass = registerClass(class extends GdkPixbuf.PixbufAnimation {}, {
            typeName: "GtkxPixbufAnimationSubclass",
        });
        // @ts-expect-error GdkPixbuf.PixbufAnimation is abstract
        const PixbufAnimation: new () => object = GdkPixbuf.PixbufAnimation;

        expect(() => new PixbufAnimation()).toThrow(Error);
        expect(new Subclass()).toBeInstanceOf(GdkPixbuf.PixbufAnimation);
        expect(new GdkPixbuf.PixbufSimpleAnim().getWidth()).toBe(0);
    });
});
