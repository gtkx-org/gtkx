import * as Gdk from "@gtkx/gi/gdk";
import * as GdkPixbuf from "@gtkx/gi/gdkpixbuf";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import * as Pango from "@gtkx/gi/pango";
import { AdwEnumListItem, AdwLeafletPage, AdwSqueezerPage, AdwViewStackPages } from "@gtkx/jsx/adw";
import {
    GdkContentDeserializer,
    GdkContentSerializer,
    GdkDeviceTool,
    GdkDmabufTexture,
    GdkGLTexture,
    GdkMemoryTexture,
    GdkMonitor,
} from "@gtkx/jsx/gdk";
import { GdkPixbufSimpleAnimIter } from "@gtkx/jsx/gdkpixbuf";
import {
    GAppInfoMonitor,
    GDBusActionGroup,
    GDBusMenuModel,
    GDBusMethodInvocation,
    GFileEnumerator,
    GFileIOStream,
    GFileInputStream,
    GFileOutputStream,
    GInetAddress,
    GVfs,
    GVolumeMonitor,
} from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkColumnViewCell,
    GtkColumnViewRow,
    GtkColumnViewSorter,
    GtkDragIcon,
    GtkLabel,
    GtkListHeader,
    GtkListItem,
    GtkPrintContext,
    GtkStyleContext,
    GtkTooltip,
    GtkTreeSelection,
} from "@gtkx/jsx/gtk";
import {
    GtkSourceAnnotations,
    GtkSourceCompletionContext,
    GtkSourceGutter,
    GtkSourceGutterLines,
    GtkSourceHover,
    GtkSourceHoverContext,
    GtkSourceHoverDisplay,
    GtkSourceLanguage,
    GtkSourceStyleScheme,
    GtkSourceView,
} from "@gtkx/jsx/gtksource";
import {
    WebKitAutomationSession,
    WebKitClipboardPermissionRequest,
    WebKitColorChooserRequest,
    WebKitDownload,
    WebKitEditorState,
    WebKitFaviconDatabase,
    WebKitHitTestResult,
    WebKitNavigationPolicyDecision,
    WebKitOptionMenu,
    WebKitPointerLockPermissionRequest,
    WebKitSecurityManager,
    WebKitWebResource,
    WebKitWebsiteDataAccessPermissionRequest,
    WebKitWindowProperties,
    WebKitXRPermissionRequest,
} from "@gtkx/jsx/webkit";
import { createPortal, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { render } from "@gtkx/testing";
import { createElement, createRef, type JSX, type ReactNode } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";

const LIBRARY_CREATED = [
    GAppInfoMonitor,
    GDBusActionGroup,
    GDBusMenuModel,
    GDBusMethodInvocation,
    GFileEnumerator,
    GFileIOStream,
    GFileInputStream,
    GFileOutputStream,
    GInetAddress,
    GdkDmabufTexture,
    GdkGLTexture,
    GdkMemoryTexture,
    GdkPixbufSimpleAnimIter,
    GtkStyleContext,
];

const FLAGGED = Object.entries({
    AdwEnumListItem: <AdwEnumListItem />,
    AdwLeafletPage: <AdwLeafletPage />,
    AdwSqueezerPage: <AdwSqueezerPage />,
    AdwViewStackPages: <AdwViewStackPages />,
    GVfs: <GVfs />,
    GVolumeMonitor: <GVolumeMonitor />,
    GdkContentDeserializer: <GdkContentDeserializer />,
    GdkContentSerializer: <GdkContentSerializer />,
    GdkDeviceTool: <GdkDeviceTool />,
    GdkMonitor: <GdkMonitor />,
    GtkColumnViewCell: <GtkColumnViewCell />,
    GtkColumnViewRow: <GtkColumnViewRow />,
    GtkColumnViewSorter: <GtkColumnViewSorter />,
    GtkListHeader: <GtkListHeader />,
    GtkListItem: <GtkListItem />,
    GtkSourceAnnotations: <GtkSourceAnnotations />,
    GtkSourceCompletionContext: <GtkSourceCompletionContext />,
    GtkSourceGutter: <GtkSourceGutter />,
    GtkSourceGutterLines: <GtkSourceGutterLines />,
    GtkSourceHover: <GtkSourceHover />,
    GtkSourceHoverContext: <GtkSourceHoverContext />,
    GtkSourceHoverDisplay: <GtkSourceHoverDisplay />,
    GtkSourceLanguage: <GtkSourceLanguage />,
    GtkSourceStyleScheme: <GtkSourceStyleScheme />,
    GtkTooltip: <GtkTooltip />,
    GtkTreeSelection: <GtkTreeSelection />,
    WebKitAutomationSession: <WebKitAutomationSession />,
    WebKitClipboardPermissionRequest: <WebKitClipboardPermissionRequest />,
    WebKitColorChooserRequest: <WebKitColorChooserRequest rgba={new Gdk.RGBA()} />,
    WebKitDownload: <WebKitDownload />,
    WebKitEditorState: <WebKitEditorState />,
    WebKitFaviconDatabase: <WebKitFaviconDatabase />,
    WebKitHitTestResult: <WebKitHitTestResult />,
    WebKitNavigationPolicyDecision: <WebKitNavigationPolicyDecision />,
    WebKitOptionMenu: <WebKitOptionMenu />,
    WebKitPointerLockPermissionRequest: <WebKitPointerLockPermissionRequest />,
    WebKitSecurityManager: <WebKitSecurityManager />,
    WebKitWebResource: <WebKitWebResource />,
    WebKitWebsiteDataAccessPermissionRequest: <WebKitWebsiteDataAccessPermissionRequest />,
    WebKitWindowProperties: <WebKitWindowProperties />,
    WebKitXRPermissionRequest: <WebKitXRPermissionRequest />,
});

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
            | "GFileInputStream"
            | "GFileOutputStream"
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

describe("elements of objects that a prop of their parent holds", () => {
    it("configure the annotations a source view creates, without a warning", async () => {
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        const view = createRef<GtkSource.View>();
        const annotations = createRef<GtkSource.Annotations>();
        await render(<GtkSourceView ref={view} annotations={<GtkSourceAnnotations ref={annotations} />} />);
        expect(annotations.current).toBeInstanceOf(GtkSource.Annotations);
        expect(view.current?.getAnnotations()).toBe(annotations.current);
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe.skipIf(future.v3ProvidedObjectErrors)("elements of objects that have an effect only in their library", () => {
    it.each(FLAGGED)("constructs %s elements and warns once", async (_name, element) => {
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        await render(createPortal(element, rootElement));
        await render(createPortal(element, rootElement));
        expect(stderr).toHaveBeenCalledTimes(1);
    });

    it("refuses a GtkPrintContext element without a warning that it has no effect", async () => {
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        await expect(render(createPortal(<GtkPrintContext />, rootElement))).rejects.toThrow();
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe.runIf(future.v3ProvidedObjectErrors)(
    "elements of objects that have an effect only in their library (future.v3ProvidedObjectErrors)",
    () => {
        it.each([...FLAGGED, ["GtkPrintContext", <GtkPrintContext />] as const])(
            "refuses a %s element",
            async (_name, element) => {
                await expect(render(createPortal(element, rootElement))).rejects.toThrow();
            },
        );
    },
);

describe("constructors of objects that crash the process when they are used", () => {
    it("throw for a class that only its library's functions create", () => {
        const context = new Gtk.Label().createPangoContext();
        // @ts-expect-error Pango.Layout is abstract
        const Layout: new (context: Pango.Context) => object = Pango.Layout;
        expect(() => new Layout(context)).toThrow(Error);
        expect(Pango.Layout.new(context).getLineCount()).toBe(1);
    });

    it("throw for a file stream, while one that Gio.File opens reads and writes", async () => {
        // @ts-expect-error Gio.FileInputStream is abstract
        const FileInputStream: new () => object = Gio.FileInputStream;
        // @ts-expect-error Gio.FileOutputStream is abstract
        const FileOutputStream: new () => object = Gio.FileOutputStream;
        expect(() => new FileInputStream()).toThrow(Error);
        expect(() => new FileOutputStream()).toThrow(Error);
        const [file, created] = Gio.File.newTmp("gtkx-stream-XXXXXX");
        created.close(null);
        const output = await file.replaceAsync(null, false, Gio.FileCreateFlags.NONE, GLib.PRIORITY_DEFAULT);
        await output.writeAsync(new Uint8Array([1, 2, 3]), GLib.PRIORITY_DEFAULT);
        output.close(null);
        const input = await file.readAsync(GLib.PRIORITY_DEFAULT);
        const bytes = await input.readBytesAsync(8, GLib.PRIORITY_DEFAULT);
        input.close(null);
        file.delete(null);
        expect(output).toBeInstanceOf(Gio.FileOutputStream);
        expect(input).toBeInstanceOf(Gio.FileInputStream);
        expect(bytes.getSize()).toBe(3);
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
