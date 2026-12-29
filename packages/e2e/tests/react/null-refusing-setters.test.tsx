import type {
    AdwAboutDialogProps,
    AdwActionRowProps,
    AdwCarouselProps,
    AdwFlapProps,
    AdwLeafletProps,
    AdwSplitButtonProps,
    AdwSpringAnimationProps,
    AdwTabViewProps,
    AdwWindowTitleProps,
} from "@gtkx/jsx/adw";
import type { GdkGLTextureBuilderProps, GdkMemoryTextureBuilderProps } from "@gtkx/jsx/gdk";
import type { GApplicationProps, GSimpleActionProps } from "@gtkx/jsx/gio";
import type {
    GtkAlertDialogProps,
    GtkButtonProps,
    GtkCalendarProps,
    GtkColorButtonProps,
    GtkColorDialogButtonProps,
    GtkColorDialogProps,
    GtkEntryBufferProps,
    GtkEntryProps,
    GtkFileChooserWidgetProps,
    GtkFileDialogProps,
    GtkFontButtonProps,
    GtkFontDialogButtonProps,
    GtkFontChooserWidgetProps,
    GtkFontDialogProps,
    GtkLabelProps,
    GtkLinkButtonProps,
    GtkLockButtonProps,
    GtkPrintDialogProps,
    GtkTextBufferProps,
    GtkTreeViewColumnProps,
} from "@gtkx/jsx/gtk";
import type { NativeInstance } from "@gtkx/runtime";
import type { ReactElement } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { AdwPreferencesDialog, AdwPreferencesPage, AdwSplitButton, AdwTabPage, AdwTabView } from "@gtkx/jsx/adw";
import {
    GtkAlertDialog,
    GtkButton,
    GtkColorDialog,
    GtkColorDialogButton,
    GtkEntry,
    GtkEntryBuffer,
    GtkFileChooserWidget,
    GtkFontButton,
    GtkFontChooserWidget,
    GtkLabel,
    GtkLinkButton,
    GtkStack,
    GtkTextBuffer,
    GtkTextView,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { describe, expect, expectTypeOf, it, onTestFinished } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const display = (): Gdk.Display => {
    const value = Gdk.Display.getDefault();

    if (value === null) {
        throw new Error("Expected a default display");
    }

    return value;
};

const destroyed = <T extends GObject.Object>(object: T): T => {
    onTestFinished(() => {
        if (object instanceof Gtk.Window) {
            object.destroy();
        }
    });

    return object;
};

const springParams = (): Adw.SpringParams => Adw.SpringParams.new(0.5, 1, 100);
const dampingRatio = (value: unknown): unknown => (value instanceof Adw.SpringParams ? value.getDampingRatio() : value);
const rgbaText = (value: unknown): unknown => (value instanceof Gdk.RGBA ? value.toString() : value);

const red = (): Gdk.RGBA => {
    const rgba = new Gdk.RGBA();
    rgba.parse("red");

    return rgba;
};

describe("setters whose library refuses null", () => {
    it("take no null where their library refuses it", () => {
        expectTypeOf<Gio.Notification["setBody"]>().parameter(0).toEqualTypeOf<string>();
        expectTypeOf<Gdk.MemoryTextureBuilder["setBytes"]>().parameter(0).toEqualTypeOf<GLib.Bytes | Uint8Array>();
    });

    it("rejects a null notification body passed without types", async () => {
        const notification = Gio.Notification.new("Saved");

        const setBody = (body: string): void => {
            notification.setBody(body);
        };

        setBody("Your changes are saved.");

        const criticals = await collectCriticals(() => {
            expect(() => {
                Reflect.apply(setBody, undefined, [null]);
            }).toThrow(TypeError);
        });

        expect(criticals).toEqual([]);
    });

    it("rejects null bytes passed to a memory texture builder without types", async () => {
        const builder = new Gdk.MemoryTextureBuilder();
        const bytes = GLib.Bytes.new(new Uint8Array(4));

        const setBytes = (value: GLib.Bytes): void => {
            builder.setBytes(value);
        };

        setBytes(bytes);

        const criticals = await collectCriticals(() => {
            expect(() => {
                Reflect.apply(setBytes, undefined, [null]);
            }).toThrow(TypeError);
        });

        expect(criticals).toEqual([]);
        expect(builder.getBytes()?.getSize()).toBe(4);
    });
});

describe("properties written from a GObject.Value or undefined", () => {
    it("writes a GObject.Value of the fundamental type the property holds", () => {
        const dropDown = new Gtk.DropDown();
        const expression = Gtk.PropertyExpression.new(Gtk.StringObject, null, "string");
        const value = new GObject.Value();
        value.init(GObject.typeFromName("GtkExpression"));
        Gtk.valueSetExpression(value, expression);
        dropDown.setProperty("expression", value);
        expect(dropDown.expression).toBe(expression);
    });

    it("rejects an uninitialized GObject.Value", async () => {
        const buffer = new Gtk.EntryBuffer({ text: "Draft" });

        const criticals = await collectCriticals(() => {
            expect(() => {
                buffer.setProperty("text", new GObject.Value());
            }).toThrow(TypeError);
        });

        expect(criticals).toEqual([]);
        expect(buffer.text).toBe("Draft");
    });

    it("rejects null in any form written to a property whose write refuses it", async () => {
        const buffer = new Gtk.EntryBuffer({ text: "Draft" });
        const noText = new GObject.Value();
        noText.init(GObject.typeFromName("gchararray"));

        const writes: (() => void)[] = [
            () => {
                buffer.setProperty("text", null);
            },
            () => {
                buffer.setProperty("text", noText);
            },
            () => {
                Reflect.apply(GObject.setProperty, undefined, [buffer, "text", undefined]);
            },
            () => {
                Reflect.set(buffer, "text", undefined);
            },
        ];

        const criticals = await collectCriticals(() => {
            for (const write of writes) {
                expect(write).toThrow(TypeError);
            }
        });

        expect(criticals).toEqual([]);
        expect(buffer.text).toBe("Draft");
    });
});

describe("properties whose setter refuses null", () => {
    it("take no null in constructor props where the setter refuses it", () => {
        expectTypeOf<Gtk.ButtonConstructorProps["iconName"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<Gtk.AlertDialogConstructorProps["buttons"]>().toEqualTypeOf<string[] | undefined>();
        expectTypeOf<Gtk.WindowConstructorProps["display"]>().toEqualTypeOf<NativeInstance<Gdk.Display> | undefined>();

        expectTypeOf<Adw.PreferencesDialogConstructorProps["visiblePage"]>().toEqualTypeOf<
            NativeInstance<Gtk.Widget> | undefined
        >();

        expectTypeOf<Gdk.MemoryTextureBuilderConstructorProps["bytes"]>().toEqualTypeOf<GLib.Bytes | undefined>();
        expectTypeOf<Gio.ApplicationConstructorProps["version"]>().toEqualTypeOf<string | undefined>();
    });

    it("take null in string constructor props that have no setter or whose setter takes it", () => {
        expectTypeOf<Adw.ActionRowConstructorProps["iconName"]>().toEqualTypeOf<string | null | undefined>();
        expectTypeOf<Gtk.LockButtonConstructorProps["textLock"]>().toEqualTypeOf<string | null | undefined>();
    });

    it("take no selected page of null, which libadwaita refuses while it has pages to select", () => {
        expectTypeOf<Adw.TabViewWritableProperties["selectedPage"]>().toEqualTypeOf<NativeInstance<Adw.TabPage>>();

        expectTypeOf<Adw.ViewStackPagesWritableProperties["selectedPage"]>().toEqualTypeOf<
            NativeInstance<Adw.ViewStackPage>
        >();
    });

    const CONSTRUCTOR_PROPS: { name: string; type: new (props: never) => GObject.Object }[] = [
        { name: "Adw.PreferencesDialog.visiblePage", type: Adw.PreferencesDialog },
        { name: "Gtk.Button.iconName", type: Gtk.Button },
        { name: "Gtk.EntryBuffer.text", type: Gtk.EntryBuffer },
        { name: "Gtk.FontChooserWidget.previewText", type: Gtk.FontChooserWidget },
    ];

    it.each(CONSTRUCTOR_PROPS)("rejects a null $name constructor prop without types", async ({ name, type }) => {
        const property = name.slice(name.lastIndexOf(".") + 1);

        const criticals = await collectCriticals(() => {
            expect(() => {
                Reflect.construct(type, [{ [property]: null }]);
            }).toThrow(TypeError);
        });

        expect(criticals).toEqual([]);
    });

    it("rejects null written by name to a property whose write refuses it", async () => {
        const buffer = new Gtk.EntryBuffer({ text: "Draft" });

        const criticals = await collectCriticals(() => {
            expect(() => {
                Reflect.apply(GObject.setProperty, undefined, [buffer, "text", null]);
            }).toThrow(TypeError);
        });

        expect(criticals).toEqual([]);
        expect(buffer.text).toBe("Draft");
    });

    it("constructs no text view from a null buffer, which a later write replaces with a new buffer", async () => {
        expectTypeOf<Gtk.TextViewConstructorProps["buffer"]>().toEqualTypeOf<
            NativeInstance<Gtk.TextBuffer> | undefined
        >();

        const criticals = await collectCriticals(() => {
            expect(() => {
                Reflect.construct(Gtk.TextView, [{ buffer: null }]);
            }).toThrow(TypeError);
        });

        const view = new Gtk.TextView();
        const buffer = view.buffer;
        view.buffer = null;
        expect(criticals).toEqual([]);
        expect(view.buffer).toBeInstanceOf(Gtk.TextBuffer);
        expect(view.buffer).not.toBe(buffer);
    });

    it("constructs a stateless action from a null state, which its setter refuses afterwards", async () => {
        expectTypeOf<Gio.SimpleActionConstructorProps["state"]>().toEqualTypeOf<GLib.Variant | null | undefined>();

        const criticals = await collectCriticals(() => {
            const action = new Gio.SimpleAction({ name: "save", state: null });
            expect(action.getState()).toBeNull();
        });

        expect(criticals).toEqual([]);
    });

    const PROPERTIES: {
        name: string;
        create: () => GObject.Object;
        value: (object: GObject.Object) => unknown;
        read?: (value: unknown) => unknown;
    }[] = [
        {
            name: "Adw.TimedAnimation.target",
            create: () => {
                const widget = new Gtk.Button();

                return Adw.TimedAnimation.new(widget, 0, 1, 100, Adw.PropertyAnimationTarget.new(widget, "opacity"));
            },
            value: () => Adw.PropertyAnimationTarget.new(new Gtk.Button(), "opacity"),
        },
        {
            name: "Adw.SpringAnimation.springParams",
            create: () => {
                const widget = new Gtk.Button();
                const target = Adw.PropertyAnimationTarget.new(widget, "opacity");

                return Adw.SpringAnimation.new(widget, 0, 1, Adw.SpringParams.new(1, 1, 100), target);
            },
            value: springParams,
            read: dampingRatio,
        },
        {
            name: "Adw.Carousel.scrollParams",
            create: () => new Adw.Carousel(),
            value: springParams,
            read: dampingRatio,
        },
        { name: "Adw.Flap.revealParams", create: () => new Adw.Flap(), value: springParams, read: dampingRatio },
        {
            name: "Adw.Leaflet.childTransitionParams",
            create: () => new Adw.Leaflet(),
            value: springParams,
            read: dampingRatio,
        },
        {
            name: "Adw.Leaflet.visibleChild",
            create: () => new Adw.Leaflet(),
            value: (leaflet) => {
                const child = new Gtk.Label();

                if (leaflet instanceof Adw.Leaflet) {
                    leaflet.append(new Gtk.Label());
                    leaflet.append(child);
                }

                return child;
            },
        },
        {
            name: "Adw.Leaflet.visibleChildName",
            create: () => new Adw.Leaflet(),
            value: (leaflet) => {
                if (leaflet instanceof Adw.Leaflet) {
                    leaflet.append(new Gtk.Label());
                    leaflet.append(new Gtk.Label()).setName("second");
                }

                return "second";
            },
        },
        {
            name: "Adw.MultiLayoutView.layout",
            create: () => new Adw.MultiLayoutView(),
            value: (view) => {
                const layout = Adw.Layout.new(new Gtk.Label());

                if (view instanceof Adw.MultiLayoutView) {
                    view.addLayout(Adw.Layout.new(new Gtk.Label()));
                    view.addLayout(layout);
                }

                return layout;
            },
        },
        {
            name: "Adw.PreferencesDialog.visiblePage",
            create: () => new Adw.PreferencesDialog(),
            value: (dialog) => {
                const page = new Adw.PreferencesPage();

                if (dialog instanceof Adw.PreferencesDialog) {
                    dialog.add(new Adw.PreferencesPage());
                    dialog.add(page);
                }

                return page;
            },
        },
        { name: "Adw.SplitButton.iconName", create: () => new Adw.SplitButton(), value: () => "edit-copy-symbolic" },
        { name: "Adw.SplitButton.label", create: () => new Adw.SplitButton(), value: () => "Copy" },
        {
            name: "Adw.TabView.defaultIcon",
            create: () => new Adw.TabView(),
            value: () => Gio.ThemedIcon.new("document-new-symbolic"),
        },
        {
            name: "Adw.TabView.selectedPage",
            create: () => new Adw.TabView(),
            value: (view) => {
                if (view instanceof Adw.TabView) {
                    view.append(new Gtk.Label());

                    return view.append(new Gtk.Label());
                }

                return undefined;
            },
        },
        {
            name: "Adw.ViewStack.visibleChild",
            create: () => new Adw.ViewStack(),
            value: (stack) => {
                const child = new Gtk.Label();

                if (stack instanceof Adw.ViewStack) {
                    stack.add(new Gtk.Label());
                    stack.add(child);
                }

                return child;
            },
        },
        {
            name: "Adw.ViewStackPages.selectedPage",
            create: () => {
                const stack = new Adw.ViewStack();
                stack.addNamed(new Gtk.Label(), "first");
                stack.addNamed(new Gtk.Label(), "second");

                return stack.getPages();
            },
            value: (pages) => (pages instanceof Adw.ViewStackPages ? pages.getItem(1) : undefined),
        },
        { name: "Gdk.DmabufTextureBuilder.display", create: () => new Gdk.DmabufTextureBuilder(), value: display },
        {
            name: "Gdk.GLTextureBuilder.colorState",
            create: () => new Gdk.GLTextureBuilder(),
            value: () => Gdk.ColorState.getRec2100Pq(),
            read: (value) => value instanceof Gdk.ColorState && value.equal(Gdk.ColorState.getRec2100Pq()),
        },
        {
            name: "Gdk.MemoryTextureBuilder.colorState",
            create: () => new Gdk.MemoryTextureBuilder(),
            value: () => Gdk.ColorState.getRec2100Pq(),
            read: (value) => value instanceof Gdk.ColorState && value.equal(Gdk.ColorState.getRec2100Pq()),
        },
        { name: "Gio.Application.version", create: () => new Gio.Application(), value: () => "1.0" },
        { name: "Gtk.AlertDialog.detail", create: () => new Gtk.AlertDialog(), value: () => "Detail" },
        { name: "Gtk.AlertDialog.message", create: () => new Gtk.AlertDialog(), value: () => "Message" },
        { name: "Gtk.Button.iconName", create: () => new Gtk.Button(), value: () => "edit-copy-symbolic" },
        {
            name: "Gtk.Calendar.date",
            create: () => new Gtk.Calendar(),
            value: () => GLib.DateTime.newLocal(2001, 2, 3, 0, 0, 0),
            read: (value) => (value instanceof GLib.DateTime ? value.format("%F") : value),
        },
        { name: "Gtk.ColorChooserWidget.rgba", create: () => new Gtk.ColorChooserWidget(), value: red, read: rgbaText },
        { name: "Gtk.ColorDialog.title", create: () => new Gtk.ColorDialog(), value: () => "Pick" },
        { name: "Gtk.ColorDialogButton.rgba", create: () => new Gtk.ColorDialogButton(), value: red, read: rgbaText },
        { name: "Gtk.Entry.text", create: () => new Gtk.Entry(), value: () => "Draft" },
        { name: "Gtk.EntryBuffer.text", create: () => new Gtk.EntryBuffer(), value: () => "Draft" },
        { name: "Gtk.FileDialog.title", create: () => new Gtk.FileDialog(), value: () => "Open" },
        { name: "Gtk.FontChooserWidget.previewText", create: () => new Gtk.FontChooserWidget(), value: () => "Sample" },
        { name: "Gtk.FontDialog.title", create: () => new Gtk.FontDialog(), value: () => "Pick" },
        {
            name: "Gtk.FontDialogButton.fontDesc",
            create: () => new Gtk.FontDialogButton(),
            value: () => Pango.FontDescription.fromString("Serif 12"),
            read: (value) => (value instanceof Pango.FontDescription ? value.toString() : value),
        },
        { name: "Gtk.LinkButton.uri", create: () => new Gtk.LinkButton(), value: () => "https://example.org/" },
        { name: "Gtk.MountOperation.display", create: () => new Gtk.MountOperation(), value: display },
        { name: "Gtk.PrintDialog.acceptLabel", create: () => new Gtk.PrintDialog(), value: () => "Print" },
        { name: "Gtk.PrintDialog.pageSetup", create: () => new Gtk.PrintDialog(), value: () => new Gtk.PageSetup() },
        {
            name: "Gtk.PrintDialog.printSettings",
            create: () => new Gtk.PrintDialog(),
            value: () => new Gtk.PrintSettings(),
        },
        { name: "Gtk.PrintDialog.title", create: () => new Gtk.PrintDialog(), value: () => "Print" },
        {
            name: "Gtk.PrintUnixDialog.pageSetup",
            create: () => destroyed(new Gtk.PrintUnixDialog()),
            value: () => new Gtk.PageSetup(),
        },
        {
            name: "Gtk.Stack.visibleChild",
            create: () => new Gtk.Stack(),
            value: (stack) => {
                const child = new Gtk.Label();

                if (stack instanceof Gtk.Stack) {
                    stack.addChild(new Gtk.Label());
                    stack.addChild(child);
                }

                return child;
            },
        },
        { name: "Gtk.StyleContext.display", create: () => new Gtk.Label().getStyleContext(), value: display },
        { name: "Gtk.TextBuffer.text", create: () => new Gtk.TextBuffer(), value: () => "Draft" },
        { name: "Gtk.Window.display", create: () => destroyed(new Gtk.Window()), value: display },
    ];

    it.each(PROPERTIES)("rejects null written to $name without types", async ({ name, create, value, read }) => {
        const property = name.slice(name.lastIndexOf(".") + 1);
        const comparable = read ?? ((held: unknown) => held);
        const object = create();
        const written = value(object);
        Reflect.set(object, property, written);

        const criticals = await collectCriticals(() => {
            expect(() => Reflect.set(object, property, null)).toThrow(TypeError);
        });

        expect(criticals).toEqual([]);
        expect(comparable(Reflect.get(object, property))).toEqual(comparable(written));
    });
});

describe("properties whose getter returns null", () => {
    it("read as nullable where GIR marks the getter nullable", () => {
        const row = new Adw.ActionRow();
        const page = new Adw.PreferencesPage();
        expectTypeOf(row.iconName).toEqualTypeOf<string | null>();
        expectTypeOf(page.iconName).toEqualTypeOf<string | null>();
        expectTypeOf(GObject.getProperty(page, "iconName")).toEqualTypeOf<string | null>();
        expectTypeOf<Gtk.FontChooserWidget["font"]>().toEqualTypeOf<string | null>();

        expectTypeOf<Parameters<NonNullable<AdwActionRowProps["onNotifyIconName"]>>[0]>().toEqualTypeOf<
            string | null
        >();

        expect(row.iconName).toBeNull();
        expect(page.iconName).toBeNull();
        expect(new Gtk.FontChooserWidget().font).toBeNull();
    });

    it("read as strings where libadwaita's nullable getter never returns null", () => {
        const row = new Adw.ActionRow();
        expectTypeOf(row.subtitle).toEqualTypeOf<string>();
        expectTypeOf(row.getSubtitle()).toEqualTypeOf<string>();
        expectTypeOf<Adw.AlertDialog["heading"]>().toEqualTypeOf<string>();
        expect(row.subtitle).toBe("");
    });
});

describe("JSX props whose setter refuses null", () => {
    it("take no null where the setter refuses it", () => {
        expectTypeOf<AdwCarouselProps["scrollParams"]>().toEqualTypeOf<Adw.SpringParams | undefined>();
        expectTypeOf<AdwFlapProps["revealParams"]>().toEqualTypeOf<Adw.SpringParams | undefined>();
        expectTypeOf<AdwLeafletProps["childTransitionParams"]>().toEqualTypeOf<Adw.SpringParams | undefined>();
        expectTypeOf<AdwLeafletProps["visibleChildName"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<AdwSplitButtonProps["iconName"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<AdwSplitButtonProps["label"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<AdwSpringAnimationProps["springParams"]>().toEqualTypeOf<Adw.SpringParams>();
        expectTypeOf<AdwTabViewProps["selectedPage"]>().toEqualTypeOf<NativeInstance<Adw.TabPage> | undefined>();
        expectTypeOf<GdkGLTextureBuilderProps["colorState"]>().toEqualTypeOf<Gdk.ColorState | undefined>();
        expectTypeOf<GdkMemoryTextureBuilderProps["bytes"]>().toEqualTypeOf<GLib.Bytes | undefined>();
        expectTypeOf<GdkMemoryTextureBuilderProps["colorState"]>().toEqualTypeOf<Gdk.ColorState | undefined>();
        expectTypeOf<GApplicationProps["version"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GSimpleActionProps["state"]>().toEqualTypeOf<GLib.Variant | undefined>();
        expectTypeOf<GtkAlertDialogProps["buttons"]>().toEqualTypeOf<string[] | undefined>();
        expectTypeOf<GtkAlertDialogProps["detail"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkAlertDialogProps["message"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkButtonProps["iconName"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkCalendarProps["date"]>().toEqualTypeOf<GLib.DateTime | undefined>();
        expectTypeOf<GtkColorButtonProps["rgba"]>().toEqualTypeOf<Gdk.RGBA | undefined>();
        expectTypeOf<GtkColorDialogProps["title"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkColorDialogButtonProps["rgba"]>().toEqualTypeOf<Gdk.RGBA | undefined>();
        expectTypeOf<GtkEntryProps["text"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkEntryBufferProps["text"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkFileDialogProps["title"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkFontButtonProps["font"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkFontDialogProps["title"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkFontDialogButtonProps["fontDesc"]>().toEqualTypeOf<Pango.FontDescription | undefined>();
        expectTypeOf<GtkLinkButtonProps["uri"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkPrintDialogProps["acceptLabel"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkPrintDialogProps["title"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkTextBufferProps["text"]>().toEqualTypeOf<string | undefined>();
    });

    it("take no null in string props whose write refuses it, and keep it where the write takes it", () => {
        expectTypeOf<GtkLabelProps["label"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkFontChooserWidgetProps["previewText"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<GtkTreeViewColumnProps["title"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<AdwAboutDialogProps["applicationName"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<AdwActionRowProps["subtitle"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<AdwWindowTitleProps["title"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<AdwActionRowProps["iconName"]>().toEqualTypeOf<string | null | undefined>();
        expectTypeOf<GtkLockButtonProps["textLock"]>().toEqualTypeOf<string | null | undefined>();
    });

    it("rejects a null previewText passed to a font chooser without types", async () => {
        const held: { chooser: Gtk.FontChooserWidget | null } = { chooser: null };

        const onRef = (chooser: Gtk.FontChooserWidget | null): void => {
            held.chooser ??= chooser;
        };

        const untyped: Record<string, unknown> = { previewText: null };
        const { rerender } = await render(<GtkFontChooserWidget ref={onRef} previewText="Sample" />);

        const criticals = await collectCriticals(async () => {
            await expect(rerender(<GtkFontChooserWidget ref={onRef} {...untyped} />)).rejects.toThrow();
        });

        expect(criticals).toEqual([]);
        expect(held.chooser?.getPreviewText()).toBe("Sample");
    });

    it("take null in object props whose write takes it, which clears a file chooser's filter", async () => {
        expectTypeOf<GtkFileChooserWidgetProps["filter"]>().toEqualTypeOf<
            NativeInstance<Gtk.FileFilter> | ReactElement | null | undefined
        >();

        const filter = new Gtk.FileFilter();
        const held: { chooser: Gtk.FileChooserWidget | null } = { chooser: null };

        const onRef = (chooser: Gtk.FileChooserWidget | null): void => {
            held.chooser ??= chooser;
        };

        const { rerender } = await render(<GtkFileChooserWidget ref={onRef} filter={filter} />);
        const criticals = await collectCriticals(() => rerender(<GtkFileChooserWidget ref={onRef} filter={null} />));
        expect(criticals).toEqual([]);
        expect(held.chooser?.getFilter()).toBeNull();
    });

    it("keeps the selected page of an AdwTabView when the prop is removed", async () => {
        const held: { view: Adw.TabView | null } = { view: null };

        const onRef = (view: Adw.TabView | null): void => {
            held.view ??= view;
        };

        const element = (selectedPage?: Adw.TabPage) => (
            <AdwTabView ref={onRef} selectedPage={selectedPage}>
                <AdwTabPage title="General">
                    <GtkLabel label="General" />
                </AdwTabPage>
                <AdwTabPage title="Advanced">
                    <GtkLabel label="Advanced" />
                </AdwTabPage>
            </AdwTabView>
        );

        const { rerender } = await render(element());
        const page = held.view?.getNthPage(1);
        await rerender(element(page));
        const criticals = await collectCriticals(() => rerender(element()));
        expect(criticals).toEqual([]);
        expect(held.view?.selectedPage).toBe(page);
    });

    const SLOT_REMOVALS: {
        name: string;
        element: (slot: ReactElement | undefined) => ReactElement;
        slot: () => ReactElement;
    }[] = [
        {
            name: "visibleChild of a GtkStack",
            element: (slot) => <GtkStack visibleChild={slot} />,
            slot: () => <GtkLabel label="Page" />,
        },
        {
            name: "visiblePage of an AdwPreferencesDialog",
            element: (slot) => <AdwPreferencesDialog visiblePage={slot} />,
            slot: () => <AdwPreferencesPage title="General" />,
        },
    ];

    it.each(SLOT_REMOVALS)("removes the element in the $name slot", async ({ element, slot }) => {
        const { rerender } = await render(element(slot()));
        const criticals = await collectCriticals(() => rerender(element(undefined)));
        expect(criticals).toEqual([]);
    });

    it("rejects a null iconName passed to a button without types", async () => {
        const held: { button: Gtk.Button | null } = { button: null };

        const onRef = (button: Gtk.Button | null): void => {
            held.button ??= button;
        };

        const untyped: Record<string, unknown> = { iconName: null };
        const { rerender } = await render(<GtkButton ref={onRef} iconName="edit-copy-symbolic" />);

        const criticals = await collectCriticals(async () => {
            await expect(rerender(<GtkButton ref={onRef} {...untyped} />)).rejects.toThrow();
        });

        expect(criticals).toEqual([]);
        expect(held.button?.getIconName()).toBe("edit-copy-symbolic");
    });

    const REMOVALS: {
        name: string;
        element: (onRef: (object: GObject.Object | null) => void, props: Record<string, unknown>) => ReactElement;
        prop: string;
        value: () => unknown;
        removed: unknown;
        read?: (value: unknown) => unknown;
        isRooted?: boolean;
    }[] = [
        {
            name: "clears the text of a GtkEntryBuffer",
            element: (onRef, props) => <GtkEntry buffer={<GtkEntryBuffer ref={onRef} {...props} />} />,
            prop: "text",
            value: () => "Draft",
            removed: "",
        },
        {
            name: "clears the text of a GtkTextBuffer",
            element: (onRef, props) => <GtkTextView buffer={<GtkTextBuffer ref={onRef} {...props} />} />,
            prop: "text",
            value: () => "Draft",
            removed: "",
        },
        {
            name: "clears the buttons of a GtkAlertDialog",
            element: (onRef, props) => (
                <>
                    <GtkWindow />
                    <GtkAlertDialog ref={onRef} {...props} />
                </>
            ),
            prop: "buttons",
            value: () => ["OK"],
            removed: [],
            isRooted: true,
        },
        {
            name: "restores the declared default font of a GtkFontButton",
            element: (onRef, props) => <GtkFontButton ref={onRef} {...props} />,
            prop: "font",
            value: () => "Serif 12",
            removed: "Sans 10",
        },
        {
            name: "keeps the last iconName of a GtkButton",
            element: (onRef, props) => <GtkButton ref={onRef} {...props} />,
            prop: "iconName",
            value: () => "edit-copy-symbolic",
            removed: "edit-copy-symbolic",
        },
        {
            name: "keeps the last label of an AdwSplitButton",
            element: (onRef, props) => <AdwSplitButton ref={onRef} {...props} />,
            prop: "label",
            value: () => "Copy",
            removed: "Copy",
        },
        {
            name: "keeps the last uri of a GtkLinkButton",
            element: (onRef, props) => <GtkLinkButton ref={onRef} {...props} />,
            prop: "uri",
            value: () => "https://example.org/",
            removed: "https://example.org/",
        },
        {
            name: "keeps the last message of a GtkAlertDialog",
            element: (onRef, props) => (
                <>
                    <GtkWindow />
                    <GtkAlertDialog ref={onRef} {...props} />
                </>
            ),
            prop: "message",
            value: () => "Message",
            removed: "Message",
            isRooted: true,
        },
        {
            name: "keeps the last title of a GtkColorDialog",
            element: (onRef, props) => <GtkColorDialogButton dialog={<GtkColorDialog ref={onRef} {...props} />} />,
            prop: "title",
            value: () => "Pick",
            removed: "Pick",
        },
        {
            name: "keeps the last rgba of a GtkColorDialogButton",
            element: (onRef, props) => <GtkColorDialogButton ref={onRef} {...props} />,
            prop: "rgba",
            value: red,
            removed: "rgb(255,0,0)",
            read: rgbaText,
        },
    ];

    it.each(REMOVALS)("$name when the prop is removed", async (removal) => {
        const { element, prop, value, removed, isRooted } = removal;
        const read = removal.read ?? ((held: unknown) => held);
        const held: { object: GObject.Object | null } = { object: null };

        const onRef = (object: GObject.Object | null): void => {
            held.object ??= object;
        };

        const { rerender } = await render(
            element(onRef, { [prop]: value() }),
            isRooted === true ? { container: rootElement } : {},
        );

        const criticals = await collectCriticals(() => rerender(element(onRef, {})));
        expect(criticals).toEqual([]);
        expect(read(held.object === null ? undefined : Reflect.get(held.object, prop))).toEqual(removed);
    });
});
