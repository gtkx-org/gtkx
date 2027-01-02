import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { AdwBreakpoint, AdwBreakpointBin, AdwCarousel, AdwSplitButton, AdwStatusPage } from "@gtkx/jsx/adw";
import { GMenu, GMenuItem } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkButton,
    type GtkButtonProps,
    GtkCalendar,
    GtkCellRendererText,
    GtkCheckButton,
    GtkDropTarget,
    GtkDropTargetAsync,
    GtkEntry,
    GtkImage,
    type GtkImageProps,
    GtkLabel,
    GtkMediaFile,
    GtkMenuButton,
    type GtkMenuButtonProps,
    GtkPaned,
    GtkPopover,
    GtkSwitch,
    type GtkSwitchProps,
    GtkTextTag,
    type GtkTextTagProps,
} from "@gtkx/jsx/gtk";
import { createPortal, rootElement } from "@gtkx/react";
import { render, screen, userEvent, within } from "@gtkx/testing";
import { createRef, type ReactNode } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";

type FontProps = Pick<GtkTextTagProps, "font" | "size" | "sizePoints" | "weight">;
type FontRef = (object: Gtk.TextTag | Gtk.CellRendererText | null) => void;

const menu = new Gio.Menu();
const icon = <GtkImage iconName="emblem-ok-symbolic" />;

const popover = (
    <GtkPopover>
        <GtkLabel label="Your menu" />
    </GtkPopover>
);

menu.append("Settings", "app.settings");

describe("a prop whose place a child takes", () => {
    it("gives way to the child that replaces a button's label", async () => {
        const button = createRef<Gtk.Button>();
        const child = createRef<Gtk.Label>();
        const { rerender } = await render(<GtkButton ref={button} label="Aa" />);

        await rerender(
            <GtkButton ref={button}>
                <GtkLabel ref={child} label="Match Case" />
            </GtkButton>,
        );

        expect(button.current?.getChild()).toBe(child.current);
    });

    it("gives way to the child that replaces a check button's label", async () => {
        const button = createRef<Gtk.CheckButton>();
        const child = createRef<Gtk.Label>();
        const { rerender } = await render(<GtkCheckButton ref={button} label="Aa" />);

        await rerender(
            <GtkCheckButton ref={button}>
                <GtkLabel ref={child} label="Match Case" />
            </GtkCheckButton>,
        );

        expect(button.current?.getChild()).toBe(child.current);
    });

    it.each([
        ["label", { label: "Save" }],
        ["iconName", { iconName: "document-save-symbolic" }],
    ])("returns a button's %s once the child has gone", async (name, props) => {
        const button = createRef<Gtk.Button>();

        const app = (child: ReactNode) => (
            <GtkButton ref={button} {...props}>
                {child}
            </GtkButton>
        );

        const { rerender } = await render(app(null));
        await rerender(app(icon));
        expect(button.current?.getChild()).toBeInstanceOf(Gtk.Image);
        expect(button.current).toHaveProperty(name, null);
        await rerender(app(null));
        expect(button.current).toHaveProperty(name, Object.values(props)[0]);
    });

    it("returns a check button's label once the child has gone", async () => {
        const button = createRef<Gtk.CheckButton>();

        const app = (child: ReactNode) => (
            <GtkCheckButton ref={button} label="Wrap">
                {child}
            </GtkCheckButton>
        );

        const { rerender } = await render(app(icon));
        expect(button.current?.getChild()).toBeInstanceOf(Gtk.Image);
        await rerender(app(null));
        expect(button.current?.getLabel()).toBe("Wrap");
    });

    it("returns a split button's label once the child has gone", async () => {
        const button = createRef<Adw.SplitButton>();

        const app = (child: ReactNode) => (
            <AdwSplitButton ref={button} label="Open">
                {child}
            </AdwSplitButton>
        );

        const { rerender } = await render(app(icon));
        expect(button.current?.getChild()).toBeInstanceOf(Gtk.Image);
        await rerender(app(null));
        expect(button.current?.getLabel()).toBe("Open");
    });

    it.each<[string, GtkMenuButtonProps]>([
        ["label", { label: "Menu" }],
        ["iconName", { iconName: "open-menu-symbolic" }],
    ])("returns a menu button's %s once the child has gone", async (name, props) => {
        const button = createRef<Gtk.MenuButton>();

        const app = (child: ReactNode) => (
            <GtkMenuButton ref={button} {...props}>
                {child}
            </GtkMenuButton>
        );

        const { rerender } = await render(app(null));
        await rerender(app(icon));
        expect(button.current?.getChild()).toBeInstanceOf(Gtk.Image);
        await rerender(app(null));
        expect(button.current).toHaveProperty(name, Object.values(props)[0]);
    });

    it.each([
        ["a menu", menu],
        [
            "a menu element",
            <GMenu key="menu">
                <GMenuItem label="Settings" action="app.settings" />
            </GMenu>,
        ],
    ])("shows a popover child instead of %s until the child has gone", async (_name, menuModel) => {
        const button = createRef<Gtk.MenuButton>();

        const app = (child: ReactNode) => (
            <GtkMenuButton ref={button} menuModel={menuModel}>
                {child}
            </GtkMenuButton>
        );

        const { rerender } = await render(app(popover));
        expect(button.current?.getPopover()).not.toBeInstanceOf(Gtk.PopoverMenu);
        await rerender(app(null));
        expect(button.current?.getMenuModel()?.getNItems()).toBe(1);
        await rerender(app(popover));
        expect(button.current?.getMenuModel()).toBeNull();
        expect(button.current?.getPopover()).not.toBeNull();
        await rerender(app(null));
        expect(button.current?.getMenuModel()?.getNItems()).toBe(1);
    });

    it("keeps the child when the prop changes, and shows the new value once the child has gone", async () => {
        const button = createRef<Gtk.Button>();

        const app = (label: string | undefined, child: ReactNode) => (
            <GtkButton ref={button} label={label}>
                {child}
            </GtkButton>
        );

        const { rerender } = await render(app("Save", icon));
        await rerender(app("Saved", icon));
        expect(button.current?.getChild()).toBeInstanceOf(Gtk.Image);
        await rerender(app("Saved", null));
        expect(button.current?.getLabel()).toBe("Saved");
        await rerender(app("Saved", icon));
        await rerender(app(undefined, icon));
        expect(button.current?.getChild()).toBeInstanceOf(Gtk.Image);
        await rerender(app(undefined, null));
        expect(button.current?.getLabel()).toBeNull();
    });

    it("keeps showing a child that another one replaces", async () => {
        const button = createRef<Gtk.Button>();
        const child = createRef<Gtk.Label>();

        const app = (version: number) => (
            <GtkButton ref={button} label="Save">
                <GtkLabel key={version} ref={child} label={`Version ${String(version)}`} />
            </GtkButton>
        );

        const { rerender } = await render(app(1));
        await rerender(app(2));
        expect(button.current?.getChild()).toBe(child.current);
        expect(child.current?.getLabel()).toBe("Version 2");
    });

    it("leaves a child's place to it when the button mounts with both", async () => {
        const button = createRef<Gtk.Button>();
        const onNotifyLabel = vi.fn();

        const app = (child: ReactNode) => (
            <GtkButton ref={button} label="Save" onNotifyLabel={onNotifyLabel}>
                {child}
            </GtkButton>
        );

        const { rerender } = await render(app(icon));
        expect(button.current?.getChild()).toBeInstanceOf(Gtk.Image);
        onNotifyLabel.mockClear();
        await rerender(app(null));
        expect(button.current?.getLabel()).toBe("Save");
        expect(onNotifyLabel).not.toHaveBeenCalled();
    });
});

describe("a prop that replaces another", () => {
    const paintable = Gdk.Paintable.newEmpty(16, 16);

    it.each<[string, GtkButtonProps, GtkButtonProps]>([
        ["an icon after a label", { iconName: undefined, label: "Save" }, { iconName: "edit-copy", label: undefined }],
        ["a label after an icon", { label: undefined, iconName: "edit-copy" }, { label: "Save", iconName: undefined }],
    ])("shows %s", async (_name, before, after) => {
        const button = createRef<Gtk.Button>();
        const { rerender } = await render(<GtkButton ref={button} {...before} />);
        await rerender(<GtkButton ref={button} {...after} />);
        expect(button.current?.getLabel()).toBe(after.label ?? null);
        expect(button.current?.getIconName()).toBe(after.iconName ?? null);
    });

    it.each<[string, GtkImageProps, GtkImageProps]>([
        [
            "an icon after a paintable",
            { iconName: undefined, paintable },
            { iconName: "edit-copy", paintable: undefined },
        ],
        [
            "a paintable after an icon",
            { paintable: undefined, iconName: "edit-copy" },
            { paintable, iconName: undefined },
        ],
        ["an icon after a file", { iconName: undefined, file: "/a.png" }, { iconName: "edit-copy", file: undefined }],
    ])("shows %s in an image", async (_name, before, after) => {
        const image = createRef<Gtk.Image>();
        const { rerender } = await render(<GtkImage ref={image} {...before} />);
        await rerender(<GtkImage ref={image} {...after} />);
        expect(image.current?.getIconName()).toBe(after.iconName ?? null);
        expect(image.current?.getPaintable()).toBe(after.paintable ?? null);
    });

    it("returns an image's icon once its paintable has gone", async () => {
        const image = createRef<Gtk.Image>();
        const app = (shown?: Gdk.Paintable) => <GtkImage ref={image} iconName="edit-copy" paintable={shown} />;
        const { rerender } = await render(app());
        await rerender(app(paintable));
        expect(image.current?.getPaintable()).toBe(paintable);
        await rerender(app());
        expect(image.current?.getIconName()).toBe("edit-copy");
    });

    it("returns a status page's icon once its paintable has gone", async () => {
        const page = createRef<Adw.StatusPage>();
        const app = (shown?: Gdk.Paintable) => <AdwStatusPage ref={page} iconName="edit-copy" paintable={shown} />;
        const { rerender } = await render(app(paintable));
        await rerender(app());
        expect(page.current?.getIconName()).toBe("edit-copy");
    });

    it("returns an entry's icon name once its paintable has gone", async () => {
        const entry = createRef<Gtk.Entry>();

        const app = (shown?: Gdk.Paintable) => (
            <GtkEntry ref={entry} primaryIconName="edit-find" primaryIconPaintable={shown} />
        );

        const { rerender } = await render(app());
        await rerender(app(paintable));
        await rerender(app());
        expect(entry.current?.getIconName(Gtk.EntryIconPosition.PRIMARY)).toBe("edit-find");
    });

    it.each<[string, (shown: Gdk.Paintable | null) => ReactNode]>([
        ["a status page", (shown) => <AdwStatusPage name="host" iconName="edit-copy" paintable={shown} />],
        ["an image", (shown) => <GtkImage name="host" iconName="edit-copy" paintable={shown} />],
    ])("shows a paintable that replaces null and comes after the icon of %s", async (_name, app) => {
        const { rerender } = await render(app(null));
        await rerender(app(paintable));
        const host = screen.getByName<Adw.StatusPage | Gtk.Image>("host");
        expect(host.getPaintable()).toBe(paintable);
        expect(host.getIconName()).toBeNull();
        await rerender(app(null));
        expect(host.getIconName()).toBe("edit-copy");
    });

    it("shows an image's gicon that replaces null and comes after its icon name", async () => {
        const image = createRef<Gtk.Image>();
        const gicon = Gio.ThemedIcon.new("edit-find");
        const app = (shown: Gio.Icon | null) => <GtkImage ref={image} iconName="edit-copy" gicon={shown} />;
        const { rerender } = await render(app(null));
        await rerender(app(gicon));
        expect(image.current?.getGicon()).toBe(gicon);
        expect(image.current?.getIconName()).toBeNull();
    });

    it("shows an entry's paintable that replaces null and comes after its icon name", async () => {
        const entry = createRef<Gtk.Entry>();

        const app = (shown: Gdk.Paintable | null) => (
            <GtkEntry ref={entry} primaryIconName="edit-find" primaryIconPaintable={shown} />
        );

        const { rerender } = await render(app(null));
        await rerender(app(paintable));
        expect(entry.current?.getIconPaintable(Gtk.EntryIconPosition.PRIMARY)).toBe(paintable);
        expect(entry.current?.getIconName(Gtk.EntryIconPosition.PRIMARY)).toBeNull();
    });

    it.each<[string, GtkImageProps, GtkImageProps]>([
        ["a paintable set before its icon", { paintable: null, iconName: "a" }, { paintable, iconName: "a" }],
        ["a paintable set after its icon", { iconName: "a", paintable: null }, { iconName: "a", paintable }],
        ["an icon changed before its paintable", { iconName: "a", paintable }, { iconName: "b", paintable }],
        ["an icon changed after its paintable", { paintable, iconName: "a" }, { paintable, iconName: "b" }],
    ])("shows what a new image shows for %s", async (_name, before, after) => {
        const fresh = createRef<Gtk.Image>();
        const updated = createRef<Gtk.Image>();

        const app = (props: GtkImageProps) => (
            <GtkBox>
                <GtkImage ref={fresh} {...after} />
                <GtkImage ref={updated} {...props} />
            </GtkBox>
        );

        const { rerender } = await render(app(before));
        await rerender(app(after));
        expect(updated.current?.getIconName()).toBe(fresh.current?.getIconName());
        expect(updated.current?.getPaintable()).toBe(fresh.current?.getPaintable());
    });

    it("returns a paintable element once the icon in its place has gone", async () => {
        const image = createRef<Gtk.Image>();
        const app = (iconName?: string) => <GtkImage ref={image} iconName={iconName} paintable={<GtkMediaFile />} />;
        const { rerender } = await render(app());
        const shown = image.current?.getPaintable();
        expect(shown).toBeInstanceOf(Gtk.MediaFile);
        await rerender(app("edit-copy"));
        expect(image.current?.getIconName()).toBe("edit-copy");
        await rerender(app());
        expect(image.current?.getPaintable()).toBe(shown);
    });

    it("returns a menu button's popover once its menu has gone", async () => {
        const button = createRef<Gtk.MenuButton>();
        const own = createRef<Gtk.Popover>();

        const app = (menuModel?: Gio.MenuModel) => (
            <GtkMenuButton ref={button} menuModel={menuModel} popover={<GtkPopover ref={own} />} />
        );

        const { rerender } = await render(app(menu));
        expect(button.current?.getMenuModel()).toBe(menu);
        await rerender(app());
        expect(button.current?.getPopover()).toBe(own.current);
        await rerender(app(menu));
        expect(button.current?.getMenuModel()).toBe(menu);
    });

    it("returns a widget's tooltip markup once its tooltip text has gone", async () => {
        const button = createRef<Gtk.Button>();
        const app = (text?: string) => <GtkButton ref={button} tooltipMarkup="<b>Save</b>" tooltipText={text} />;
        const { rerender } = await render(app());
        await rerender(app("Saving"));
        expect(button.current?.getTooltipText()).toBe("Saving");
        await rerender(app());
        expect(button.current?.getTooltipMarkup()).toBe("<b>Save</b>");
    });

    it("returns a button's label once its icon has gone", async () => {
        const button = createRef<Gtk.Button>();
        const { rerender } = await render(<GtkButton ref={button} label="Save" />);
        await rerender(<GtkButton ref={button} label="Save" iconName="edit-copy" />);
        expect(button.current?.getIconName()).toBe("edit-copy");
        await rerender(<GtkButton ref={button} label="Save" />);
        expect(button.current?.getLabel()).toBe("Save");
    });
});

describe("a font that sets what other props name", () => {
    const elements: [string, (props: FontProps, ref: FontRef) => ReactNode][] = [
        ["text tag", (props, ref) => <GtkTextTag ref={ref} {...props} />],
        ["text cell", (props, ref) => <GtkCellRendererText ref={ref} {...props} />],
    ];

    const renderFont = async (element: (props: FontProps, ref: FontRef) => ReactNode, given: FontProps) => {
        const ref = createRef<Gtk.TextTag | Gtk.CellRendererText>();

        const app = (props: FontProps) =>
            createPortal(
                element(props, (object) => {
                    ref.current = object;
                }),
                rootElement,
            );

        const { rerender } = await render(app(given));

        return { ref, rerender: (props: FontProps) => rerender(app(props)) };
    };

    it.each(elements)("keeps the weight of a %s when the font changes or goes", async (_name, element) => {
        const { ref, rerender } = await renderFont(element, { font: "Sans 12", weight: 700 });
        await rerender({ font: "Monospace 14", weight: 700 });
        expect(ref.current?.family).toBe("Monospace");
        expect(ref.current?.sizePoints).toBe(14);
        expect(ref.current?.weight).toBe(700);
        await rerender({ weight: 700 });
        expect(ref.current?.weight).toBe(700);
        expect(ref.current?.weightSet).toBe(true);
        expect(ref.current?.sizeSet).toBe(false);
    });

    it.each(elements)("keeps the weight of a %s that passes it before the font", async (_name, element) => {
        const { ref } = await renderFont(element, { weight: 700, font: "Sans 12" });
        expect(ref.current?.weight).toBe(700);
        expect(ref.current?.family).toBe("Sans");
    });

    it.each(elements)("returns a %s to the weight of its font once the weight has gone", async (_name, element) => {
        const { ref, rerender } = await renderFont(element, { font: "Sans Bold 12", weight: 300 });
        expect(ref.current?.weight).toBe(300);
        await rerender({ font: "Sans Bold 12" });
        expect(ref.current?.weight).toBe(700);
        expect(ref.current?.weightSet).toBe(true);
    });

    it.each(elements)("returns a %s to its size once its size in points has gone", async (_name, element) => {
        const { ref, rerender } = await renderFont(element, { size: 10240, sizePoints: 20 });
        expect(ref.current?.sizePoints).toBe(20);
        await rerender({ size: 10240 });
        expect(ref.current?.sizePoints).toBe(10);
        expect(ref.current?.sizeSet).toBe(true);
    });
});

describe("a removed prop that GTK marks as set", () => {
    it.each(["hexpand", "vexpand"] as const)("follows a child's expansion again once %s is removed", async (name) => {
        const box = createRef<Gtk.Box>();
        const orientation = name === "hexpand" ? Gtk.Orientation.HORIZONTAL : Gtk.Orientation.VERTICAL;

        const app = (props: { hexpand?: boolean; vexpand?: boolean }) => (
            <GtkBox ref={box} {...props}>
                <GtkEntry hexpand vexpand />
            </GtkBox>
        );

        const { rerender } = await render(app({}));
        expect(box.current?.computeExpand(orientation)).toBe(true);
        await rerender(app({ [name]: false }));
        expect(box.current?.computeExpand(orientation)).toBe(false);
        await rerender(app({}));
        expect(box.current?.computeExpand(orientation)).toBe(true);
        expect(box.current).toHaveProperty(`${name}Set`, false);
    });

    it("keeps the set property the element passes", async () => {
        const box = createRef<Gtk.Box>();
        const { rerender } = await render(<GtkBox ref={box} hexpand hexpandSet />);
        await rerender(<GtkBox ref={box} hexpandSet />);
        expect(box.current?.hexpand).toBe(false);
        expect(box.current?.hexpandSet).toBe(true);
    });

    it("returns an entry's invisible character to the one its font has", async () => {
        const entry = createRef<Gtk.Entry>();
        const { rerender } = await render(<GtkEntry ref={entry} visibility={false} />);
        const initial = entry.current?.getInvisibleChar();
        await rerender(<GtkEntry ref={entry} visibility={false} invisibleChar={120} />);
        await rerender(<GtkEntry ref={entry} visibility={false} />);
        expect(entry.current?.getInvisibleChar()).toBe(initial);
        expect(entry.current?.invisibleCharSet).toBe(false);
    });

    it.each<[string, GtkTextTagProps, (tag: Gtk.TextTag) => boolean]>([
        ["weight", { weight: 700 }, (tag) => tag.weightSet],
        ["size", { size: 20480 }, (tag) => tag.sizeSet],
        ["sizePoints", { sizePoints: 20 }, (tag) => tag.sizeSet],
        ["leftMargin", { leftMargin: 12 }, (tag) => tag.leftMarginSet],
        ["wrapMode", { wrapMode: Gtk.WrapMode.WORD }, (tag) => tag.wrapModeSet],
        ["language", { language: "de" }, (tag) => tag.languageSet],
        ["foreground", { foreground: "red" }, (tag) => tag.foregroundSet],
    ])("leaves %s of a text tag to the tags around it again", async (_name, props, isSet) => {
        const tag = createRef<Gtk.TextTag>();
        const app = (given: GtkTextTagProps) => createPortal(<GtkTextTag ref={tag} {...given} />, rootElement);
        const { rerender } = await render(app(props));
        expect(tag.current && isSet(tag.current)).toBe(true);
        await rerender(app({}));
        expect(tag.current && isSet(tag.current)).toBe(false);
    });

    it("keeps the size of a text tag given in another unit", async () => {
        const tag = createRef<Gtk.TextTag>();
        const app = (given: GtkTextTagProps) => createPortal(<GtkTextTag ref={tag} {...given} />, rootElement);
        const { rerender } = await render(app({ sizePoints: undefined, size: 10240 }));
        await rerender(app({ sizePoints: 20, size: undefined }));
        expect(tag.current?.sizePoints).toBe(20);
        expect(tag.current?.sizeSet).toBe(true);
    });

    it("leaves the alignment of a text cell to its column again", async () => {
        const cell = createRef<Gtk.CellRendererText>();
        const { rerender } = await render(createPortal(<GtkCellRendererText ref={cell} alignment={2} />, rootElement));
        expect(cell.current?.alignSet).toBe(true);
        await rerender(createPortal(<GtkCellRendererText ref={cell} />, rootElement));
        expect(cell.current?.alignSet).toBe(false);
    });

    it.skipIf(future.v3ControlledRestore)("leaves the position of a divider to GTK again", async () => {
        const paned = createRef<Gtk.Paned>();

        const app = (position?: number) => (
            <GtkPaned
                ref={paned}
                widthRequest={400}
                position={position}
                startChild={<GtkLabel label="Recipes" />}
                endChild={<GtkLabel label="No recipe" />}
            />
        );

        const { rerender } = await render(app(200));
        await rerender(app());
        expect(paned.current?.positionSet).toBe(false);
    });
});

describe("an equal boxed value", () => {
    const calendar = (date: GLib.DateTime | null) => <GtkCalendar name="due" date={date ?? undefined} />;
    const day = (date: number) => GLib.DateTime.newUtc(2026, 12, date, 0, 0, 0);
    const shownDay = () => screen.getByName<Gtk.Calendar>("due").getDate().format("%F");

    it.skipIf(future.v3ControlledRestore)("leaves a calendar on the month the user moved to", async () => {
        const { rerender } = await render(calendar(day(24)));
        const next = within(screen.getByName("due")).getByRole(Gtk.AccessibleRole.BUTTON, { name: "Next Month" });
        await userEvent.click(next);
        expect(shownDay()).toBe("2027-01-24");
        await rerender(calendar(day(24)));
        expect(shownDay()).toBe("2027-01-24");
        await rerender(calendar(day(25)));
        expect(shownDay()).toBe("2026-12-25");
    });

    it("moves a calendar to the day the same instant has in another time zone", async () => {
        const instant = GLib.DateTime.newUtc(2026, 12, 24, 23, 0, 0);
        const { rerender } = await render(calendar(instant));
        expect(shownDay()).toBe("2026-12-24");
        await rerender(calendar(instant?.toTimezone(GLib.TimeZone.newOffset(7200)) ?? null));
        expect(shownDay()).toBe("2026-12-25");
    });
});

describe("an equal boxed value without an equal method", () => {
    const params = (damping: number) => Adw.SpringParams.newFull(damping, 1, 200);
    const textFormats = () => Gdk.ContentFormats.newForGtype(GObject.TYPE_STRING);

    it.each<[string, () => ReactNode]>([
        ["tabs", () => <GtkLabel name="host" tabs={Pango.TabArray.fromString("300px")} />],
        ["scrollParams", () => <AdwCarousel name="host" scrollParams={params(20)} />],
    ])("is not written again for %s", async (_name, app) => {
        const { rerender } = await render(app());
        const write = vi.fn();
        screen.getByName("host").connect("notify", write);
        await rerender(app());
        expect(write).not.toHaveBeenCalled();
    });

    it("is not written again for the condition of a breakpoint", async () => {
        const breakpoint = createRef<Adw.Breakpoint>();

        const app = (length: number) => (
            <AdwBreakpointBin
                widthRequest={100}
                heightRequest={100}
                breakpoints={
                    <AdwBreakpoint
                        ref={breakpoint}
                        condition={Adw.BreakpointCondition.parse(`max-width: ${length}px`)}
                    />
                }
            />
        );

        const { rerender } = await render(app(400));
        const write = vi.fn();
        breakpoint.current?.connect("notify::condition", write);
        await rerender(app(400));
        expect(write).not.toHaveBeenCalled();
        await rerender(app(500));
        expect(breakpoint.current?.getCondition()?.toString()).toBe("max-width: 500px");
    });

    it("is not written again for the formats of an asynchronous drop target", async () => {
        const target = createRef<Gtk.DropTargetAsync>();

        const app = (formats: Gdk.ContentFormats) => (
            <GtkLabel label="Drop here" controllers={<GtkDropTargetAsync ref={target} formats={formats} />} />
        );

        const { rerender } = await render(app(textFormats()));
        const write = vi.fn();
        target.current?.connect("notify::formats", write);
        await rerender(app(textFormats()));
        expect(write).not.toHaveBeenCalled();
        await rerender(app(Gdk.ContentFormats.new(["image/png"])));
        expect(target.current?.getFormats()?.getMimeTypes()).toEqual(["image/png"]);
    });

    it("keeps a drop target whose construct-only formats are equal", async () => {
        const target = createRef<Gtk.DropTarget>();

        const app = (formats: Gdk.ContentFormats) => (
            <GtkLabel label="Drop here" controllers={<GtkDropTarget ref={target} formats={formats} />} />
        );

        const { rerender } = await render(app(textFormats()));
        const mounted = target.current;
        await rerender(app(textFormats()));
        expect(target.current).toBe(mounted);
        await expect(rerender(app(Gdk.ContentFormats.new(["image/png"])))).rejects.toThrow();
    });

    it("is written once it differs", async () => {
        const label = createRef<Gtk.Label>();
        const carousel = createRef<Adw.Carousel>();

        const app = (stop: number, damping: number) => (
            <GtkBox>
                <GtkLabel ref={label} tabs={Pango.TabArray.fromString(`${stop}px`)} />
                <AdwCarousel ref={carousel} scrollParams={params(damping)} />
            </GtkBox>
        );

        const { rerender } = await render(app(300, 20));
        await rerender(app(200, 10));
        expect(label.current?.getTabs()?.toString()).toBe("200px");
        expect(carousel.current?.getScrollParams().getDamping()).toBe(10);
    });
});

describe("the state of a switch", () => {
    const app = (props: GtkSwitchProps) => <GtkSwitch {...props} />;

    const shown = () => {
        const self = screen.getByRole<Gtk.Switch>(Gtk.AccessibleRole.SWITCH);

        return { active: self.getActive(), state: self.getState() };
    };

    const values = [true, false];
    const pairs = values.flatMap((active) => values.map((state) => ({ active, state })));
    const changes = pairs.flatMap((before) => pairs.map((after) => ({ before, after })));

    it.each(changes)("stays apart from its active value from $before to $after", async ({ before, after }) => {
        const { rerender } = await render(app({ ...before, onStateSet: () => true }));
        expect(shown()).toEqual(before);
        await rerender(app({ ...after, onStateSet: () => true }));
        expect(shown()).toEqual(after);
        await rerender(app({ state: before.state, active: before.active }));
        expect(shown()).toEqual(before);
    });

    it("starts apart from a default active value", async () => {
        await render(app({ defaultActive: true, state: false }));
        expect(shown()).toEqual({ active: true, state: false });
    });

    it("follows the active value while the element leaves it out", async () => {
        const { rerender } = await render(app({ active: true, state: false }));
        await rerender(app({ active: true }));
        expect(shown()).toEqual({ active: true, state: true });
        await rerender(app({ active: false }));
        expect(shown()).toEqual({ active: false, state: false });
    });

    it("follows a change by the user that no handler stops", async () => {
        const onStateSet = vi.fn(() => false);
        await render(app({ defaultActive: false, state: false, onStateSet }));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.SWITCH));
        expect(onStateSet).toHaveBeenCalledOnce();
        expect(shown()).toEqual({ active: true, state: true });
    });
});
