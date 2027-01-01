import type * as GObject from "@gtkx/gi/gobject";
import type * as Gsk from "@gtkx/gi/gsk";
import type * as Gtk from "@gtkx/gi/gtk";
import type {
    AdwLayoutSlotProps,
    AdwPropertyAnimationTargetProps,
    AdwSpringAnimationProps,
    AdwSwipeTrackerProps,
    AdwTimedAnimationProps,
} from "@gtkx/jsx/adw";
import type {
    GBufferedInputStreamProps,
    GBufferedOutputStreamProps,
    GBytesIconProps,
    GConverterInputStreamProps,
    GConverterOutputStreamProps,
    GDataInputStreamProps,
    GDataOutputStreamProps,
    GDBusObjectManagerServerProps,
    GEmblemedIconProps,
    GEmblemProps,
    GFileIconProps,
    GInetSocketAddressProps,
    GPropertyActionProps,
    GProxyAddressProps,
    GSimpleActionProps,
    GSimpleIOStreamProps,
    GSocketConnectionProps,
    GTcpConnectionProps,
    GTcpWrapperConnectionProps,
    GThemedIconProps,
    GUnixConnectionProps,
} from "@gtkx/jsx/gio";
import type { GBindingProps } from "@gtkx/jsx/gobject";
import type { GskGLShaderProps } from "@gtkx/jsx/gsk";
import type {
    GtkAlternativeTriggerProps,
    GtkLabelProps,
    GtkNamedActionProps,
    GtkPrintJobProps,
    GtkSignalActionProps,
} from "@gtkx/jsx/gtk";
import type { GtkSourceMarkProps } from "@gtkx/jsx/gtksource";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GtkSource from "@gtkx/gi/gtksource";
import { AdwCarousel, AdwSwipeTracker, AdwTimedAnimation } from "@gtkx/jsx/adw";
import { GBufferedInputStream, GMemoryInputStream, GThemedIcon } from "@gtkx/jsx/gio";
import { GskGLShader } from "@gtkx/jsx/gsk";
import { GtkSourceBuffer, GtkSourceMark, GtkSourceView } from "@gtkx/jsx/gtksource";
import { createPortal, rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";

type RequiredProps<P> = { [K in keyof P]-?: object extends Pick<P, K> ? never : K }[keyof P];

const asRoot = (element: ReactNode) => createPortal(element, rootElement);

describe("props an object must be constructed with", () => {
    it("requires them in the element props", () => {
        expectTypeOf<RequiredProps<AdwLayoutSlotProps>>().toEqualTypeOf<"id">();
        expectTypeOf<RequiredProps<AdwPropertyAnimationTargetProps>>().toEqualTypeOf<"object" | "pspec">();
        expectTypeOf<RequiredProps<AdwSpringAnimationProps>>().toEqualTypeOf<"springParams" | "target">();
        expectTypeOf<RequiredProps<AdwSwipeTrackerProps>>().toEqualTypeOf<"swipeable">();
        expectTypeOf<RequiredProps<AdwTimedAnimationProps>>().toEqualTypeOf<"target">();

        expectTypeOf<RequiredProps<GBindingProps>>().toEqualTypeOf<
            "source" | "sourceProperty" | "target" | "targetProperty"
        >();

        expectTypeOf<RequiredProps<GBufferedInputStreamProps>>().toEqualTypeOf<"baseStream">();
        expectTypeOf<RequiredProps<GBufferedOutputStreamProps>>().toEqualTypeOf<"baseStream">();
        expectTypeOf<RequiredProps<GBytesIconProps>>().toEqualTypeOf<"bytes">();
        expectTypeOf<RequiredProps<GConverterInputStreamProps>>().toEqualTypeOf<"baseStream" | "converter">();
        expectTypeOf<RequiredProps<GConverterOutputStreamProps>>().toEqualTypeOf<"baseStream" | "converter">();
        expectTypeOf<RequiredProps<GDataInputStreamProps>>().toEqualTypeOf<"baseStream">();
        expectTypeOf<RequiredProps<GDataOutputStreamProps>>().toEqualTypeOf<"baseStream">();
        expectTypeOf<RequiredProps<GDBusObjectManagerServerProps>>().toEqualTypeOf<"objectPath">();
        expectTypeOf<RequiredProps<GEmblemProps>>().toEqualTypeOf<"icon">();
        expectTypeOf<RequiredProps<GEmblemedIconProps>>().toEqualTypeOf<"gicon">();
        expectTypeOf<RequiredProps<GFileIconProps>>().toEqualTypeOf<"file">();
        expectTypeOf<RequiredProps<GInetSocketAddressProps>>().toEqualTypeOf<"address">();
        expectTypeOf<RequiredProps<GPropertyActionProps>>().toEqualTypeOf<"object" | "propertyName">();
        expectTypeOf<RequiredProps<GProxyAddressProps>>().toEqualTypeOf<"address">();
        expectTypeOf<RequiredProps<GSimpleIOStreamProps>>().toEqualTypeOf<"inputStream" | "outputStream">();
        expectTypeOf<RequiredProps<GSocketConnectionProps>>().toEqualTypeOf<"socket">();
        expectTypeOf<RequiredProps<GTcpConnectionProps>>().toEqualTypeOf<"socket">();
        expectTypeOf<RequiredProps<GTcpWrapperConnectionProps>>().toEqualTypeOf<"baseIoStream" | "socket">();
        expectTypeOf<RequiredProps<GUnixConnectionProps>>().toEqualTypeOf<"socket">();
        expectTypeOf<RequiredProps<GtkAlternativeTriggerProps>>().toEqualTypeOf<"first" | "second">();
        expectTypeOf<RequiredProps<GtkNamedActionProps>>().toEqualTypeOf<"actionName">();
        expectTypeOf<RequiredProps<GtkPrintJobProps>>().toEqualTypeOf<"pageSetup" | "printer" | "settings">();
        expectTypeOf<RequiredProps<GtkSignalActionProps>>().toEqualTypeOf<"signalName">();
    });

    it("accepts neither null nor undefined for them", () => {
        expectTypeOf<null>().not.toExtend<AdwSwipeTrackerProps["swipeable"]>();
        expectTypeOf<undefined>().not.toExtend<AdwSwipeTrackerProps["swipeable"]>();
        expectTypeOf<null>().not.toExtend<AdwLayoutSlotProps["id"]>();
        expectTypeOf<undefined>().not.toExtend<AdwLayoutSlotProps["id"]>();
        expectTypeOf<null>().not.toExtend<AdwTimedAnimationProps["target"]>();
        expectTypeOf<null>().not.toExtend<AdwSpringAnimationProps["springParams"]>();
    });

    it("requires no prop where any one of several will do, or where the object works without it", () => {
        expectTypeOf<RequiredProps<GThemedIconProps>>().toBeNever();
        expectTypeOf<RequiredProps<GskGLShaderProps>>().toBeNever();
        expectTypeOf<RequiredProps<GSimpleActionProps>>().toBeNever();
        expectTypeOf<RequiredProps<GtkLabelProps>>().toBeNever();
    });

    it("requires them in the constructor props of the bindings", () => {
        expectTypeOf<RequiredProps<Adw.SwipeTrackerConstructorProps>>().toEqualTypeOf<"swipeable">();
        expectTypeOf<RequiredProps<Adw.TimedAnimationConstructorProps>>().toEqualTypeOf<"target">();
        expectTypeOf<RequiredProps<Adw.SpringAnimationConstructorProps>>().toEqualTypeOf<"springParams" | "target">();
        expectTypeOf<RequiredProps<Gio.FilterInputStreamConstructorProps>>().toEqualTypeOf<"baseStream">();
        expectTypeOf<RequiredProps<Gio.BufferedInputStreamConstructorProps>>().toEqualTypeOf<"baseStream">();

        expectTypeOf<RequiredProps<GObject.BindingConstructorProps>>().toEqualTypeOf<
            "source" | "sourceProperty" | "target" | "targetProperty"
        >();

        expectTypeOf<RequiredProps<Gtk.PrintJobConstructorProps>>().toEqualTypeOf<
            "pageSetup" | "printer" | "settings"
        >();

        expectTypeOf<RequiredProps<Gio.ThemedIconConstructorProps>>().toBeNever();
    });

    it("accepts a required prop given as an element", async () => {
        const tracker = createRef<Adw.SwipeTracker>();
        await render(asRoot(<AdwSwipeTracker ref={tracker} swipeable={<AdwCarousel />} />));
        expect(tracker.current?.swipeable).toBeInstanceOf(Adw.Carousel);
    });

    it("accepts an animation given its target", async () => {
        const animation = createRef<Adw.TimedAnimation>();
        const target = Adw.CallbackAnimationTarget.new(() => {});
        await render(asRoot(<AdwTimedAnimation ref={animation} target={target} />));
        expect(animation.current?.target).toBe(target);
    });

    it("accepts any one of the alternatives", async () => {
        const icon = createRef<Gio.ThemedIcon>();
        await render(asRoot(<GThemedIcon ref={icon} name="document-new-symbolic" />));
        expect(icon.current?.getNames()).toContain("document-new-symbolic");
    });

    it("accepts the other alternative", async () => {
        const shader = createRef<Gsk.GLShader>();
        const source = "void mainImage(out vec4 color, in vec2 coord, in vec2 size, in vec2 uv) { color = vec4(1.0); }";
        await render(asRoot(<GskGLShader ref={shader} source={GLib.Bytes.new(new TextEncoder().encode(source))} />));
        expect(shader.current?.getNTextures()).toBe(0);
    });

    it("accepts a stream whose base stream is an element", async () => {
        const stream = createRef<Gio.BufferedInputStream>();
        await render(asRoot(<GBufferedInputStream ref={stream} baseStream={<GMemoryInputStream />} />));
        expect(stream.current?.baseStream).not.toBeNull();
    });

    it("refuses a GtkSourceView object without the properties it cannot work without", () => {
        const buffer = new GtkSource.Buffer();
        const file = new GtkSource.File({ location: Gio.File.newForPath("/notes.txt") });

        for (const construct of [
            () => new GtkSource.Mark(),
            () => new GtkSource.Mark({ category: null }),
            () => new GtkSource.FileLoader({ file }),
            () => new GtkSource.FileLoader({ buffer }),
            () => new GtkSource.FileSaver({ file }),
            () => new GtkSource.FileSaver({ buffer }),
            () => new GtkSource.Region(),
            () => new GtkSource.SearchContext(),
        ]) {
            expect(construct).toThrow(TypeError);
        }

        expectTypeOf<RequiredProps<GtkSourceMarkProps>>().toBeNever();
        expect(new GtkSource.Mark({ category: "bookmark" }).getCategory()).toBe("bookmark");
        expect(new GtkSource.FileLoader({ buffer, file }).getBuffer()).toBe(buffer);
        expect(new GtkSource.FileSaver({ buffer, file }).getFile()).toBe(file);
        expect(new GtkSource.Region({ buffer }).getBuffer()).toBe(buffer);
        expect(new GtkSource.SearchContext({ buffer }).getBuffer()).toBe(buffer);
    });

    it("refuses a mark element without a category", async () => {
        const text = (
            <GtkSourceBuffer>
                <GtkSourceMark />
                one
            </GtkSourceBuffer>
        );

        await expect(render(<GtkSourceView buffer={text} />)).rejects.toThrow(TypeError);
    });
});
