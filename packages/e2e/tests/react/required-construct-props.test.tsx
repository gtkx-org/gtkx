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
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import type * as GObject from "@gtkx/gi/gobject";
import type * as Gsk from "@gtkx/gi/gsk";
import type * as Gtk from "@gtkx/gi/gtk";
import { AdwCarousel, AdwSwipeTracker, AdwTimedAnimation } from "@gtkx/jsx/adw";
import { GBufferedInputStream, GMemoryInputStream, GThemedIcon } from "@gtkx/jsx/gio";
import { GskGLShader } from "@gtkx/jsx/gsk";
import { GtkBox, GtkImage } from "@gtkx/jsx/gtk";
import { createElementComponent, createPortal, rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";

type RequiredProps<P> = { [K in keyof P]-?: object extends Pick<P, K> ? never : K }[keyof P];

const asRoot = (element: ReactNode) => createPortal(element, rootElement);

const untyped = (typeName: string) => createElementComponent<Record<string, unknown>>(typeName);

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

    it.each([
        { name: "AdwLayoutSlot", props: {} },
        { name: "AdwPropertyAnimationTarget", props: {} },
        { name: "AdwSpringAnimation", props: {} },
        { name: "AdwSwipeTracker", props: {} },
        { name: "AdwTimedAnimation", props: {} },
        { name: "GBinding", props: {} },
        { name: "GBufferedInputStream", props: {} },
        { name: "GBufferedOutputStream", props: {} },
        { name: "GBytesIcon", props: {} },
        { name: "GConverterInputStream", props: {} },
        { name: "GConverterOutputStream", props: {} },
        { name: "GDataInputStream", props: {} },
        { name: "GDataOutputStream", props: {} },
        { name: "GDBusObjectManagerServer", props: {} },
        { name: "GEmblem", props: {} },
        { name: "GEmblemedIcon", props: {} },
        { name: "GFileIcon", props: {} },
        { name: "GInetSocketAddress", props: {} },
        { name: "GPropertyAction", props: { name: "a" } },
        { name: "GProxyAddress", props: {} },
        { name: "GSimpleIOStream", props: {} },
        { name: "GSocketConnection", props: {} },
        { name: "GTcpConnection", props: {} },
        { name: "GTcpWrapperConnection", props: {} },
        { name: "GUnixConnection", props: {} },
        { name: "GtkAlternativeTrigger", props: {} },
        { name: "GtkNamedAction", props: {} },
        { name: "GtkPrintJob", props: { title: "a" } },
        { name: "GtkSignalAction", props: {} },
        { name: "GThemedIcon", props: {} },
        { name: "GskGLShader", props: {} },
    ])("refuses a $name element without them", async ({ name, props }) => {
        const Element = untyped(name);

        await expect(render(asRoot(<Element {...props} />))).rejects.toThrow();
    });

    it.each([
        { name: "GConverterInputStream", prop: "converter", props: () => ({ baseStream: <GMemoryInputStream /> }) },
        {
            name: "GTcpWrapperConnection",
            prop: "baseIoStream",
            props: () => ({
                socket: Gio.Socket.new(Gio.SocketFamily.IPV4, Gio.SocketType.STREAM, Gio.SocketProtocol.TCP),
            }),
        },
        {
            name: "AdwSpringAnimation",
            prop: "springParams",
            props: () => ({ target: Adw.CallbackAnimationTarget.new(() => {}) }),
        },
    ])("refuses a $name element given everything but $prop", async ({ name, props }) => {
        const Element = untyped(name);

        await expect(render(asRoot(<Element {...props()} />))).rejects.toThrow();
    });

    it.each([
        { name: "a null object", typeName: "AdwSwipeTracker", props: { swipeable: null } },
        { name: "an undefined string", typeName: "AdwLayoutSlot", props: { id: undefined } },
        { name: "null in place of each alternative", typeName: "GThemedIcon", props: { name: null, names: null } },
    ])("refuses $name given for a required prop", async ({ typeName, props }) => {
        const Element = untyped(typeName);

        await expect(render(asRoot(<Element {...props} />))).rejects.toThrow();
    });

    it("refuses a required prop missing inside a widget", async () => {
        const Slot = untyped("AdwLayoutSlot");

        await expect(
            render(
                <GtkBox>
                    <Slot />
                </GtkBox>,
            ),
        ).rejects.toThrow();
    });

    it("refuses a rebuilt object whose required prop goes away", async () => {
        const image = (names: string[] | null) => <GtkImage gicon={<GThemedIcon names={names} />} />;
        const { rerender } = await render(image(["document-new-symbolic"]));

        await expect(rerender(image(null))).rejects.toThrow();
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
});
