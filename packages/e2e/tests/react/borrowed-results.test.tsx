import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import * as PangoCairo from "@gtkx/gi/pangocairo";
import assert from "node:assert/strict";
import { expect, it } from "vitest";
import { gcUntil } from "../helpers/native-utils.js";

const readAcrossCollections = async <Result extends object, Content>(
    read: () => Result | null,
    getContent: (result: Result) => Content,
): Promise<Set<Content>> => {
    const contents = new Set<Content>();

    const readOnce = (): WeakRef<Result> => {
        const result = read();
        assert(result !== null);
        contents.add(getContent(result));

        return new WeakRef(result);
    };

    for (let index = 0; index < 8; index++) {
        const result = readOnce();
        await gcUntil(() => result.deref() === undefined, 3);
    }

    return contents;
};

it("reads the attributes that Adw.EntryRow keeps", async () => {
    const row = new Adw.EntryRow();
    row.setAttributes(Pango.AttrList.fromString("0 4 weight bold"));

    const contents = await readAcrossCollections(
        () => row.getAttributes(),
        (attributes) => attributes.toString(),
    );

    expect(contents).toEqual(new Set(["0 4 weight bold"]));
});

it.each([
    {
        name: "Adw.Carousel",
        createReader: () => {
            const carousel = new Adw.Carousel();
            carousel.setScrollParams(Adw.SpringParams.new(1, 2, 300));

            return () => carousel.getScrollParams();
        },
    },
    {
        name: "Adw.Flap",
        createReader: () => {
            const flap = new Adw.Flap();
            flap.setRevealParams(Adw.SpringParams.new(1, 2, 300));

            return () => flap.getRevealParams();
        },
    },
    {
        name: "Adw.Leaflet",
        createReader: () => {
            const leaflet = new Adw.Leaflet();
            leaflet.setChildTransitionParams(Adw.SpringParams.new(1, 2, 300));

            return () => leaflet.getChildTransitionParams();
        },
    },
])("reads the spring params that $name keeps", async ({ createReader }) => {
    const read = createReader();
    const others: Adw.SpringParams[] = [];

    const contents = await readAcrossCollections(
        () => {
            others.push(...Array.from({ length: 1000 }, () => Adw.SpringParams.new(4, 5, 600)));

            return read();
        },
        (params) => params.getStiffness(),
    );

    expect(contents).toEqual(new Set([300]));
});

it("reads the color state that Gdk.TextureDownloader keeps", async () => {
    const params = new Gdk.CicpParams();
    params.setColorPrimaries(9);
    params.setTransferFunction(13);
    params.setMatrixCoefficients(0);
    params.setRange(Gdk.CicpRange.FULL);

    const downloader = new Gdk.TextureDownloader(
        Gdk.MemoryTexture.new(1, 1, Gdk.MemoryFormat.R8G8B8A8, new GLib.Bytes(new Uint8Array(4)), 4),
    );

    downloader.setColorState(params.buildColorState());

    const contents = await readAcrossCollections(
        () => downloader.getColorState(),
        (colorState) => colorState.createCicpParams()?.getColorPrimaries(),
    );

    expect(contents).toEqual(new Set([9]));
});

it("leaves the string that Gdk.RGBA.print appends to with its caller", async () => {
    const color = new Gdk.RGBA({ red: 1, green: 0, blue: 0, alpha: 1 });

    const contents = await readAcrossCollections(
        () => color.print(GLib.String.new("color ")),
        (string) => string.str,
    );

    expect(contents).toEqual(new Set(["color rgb(255,0,0)"]));
});

it.each([
    { name: "getFontMap", read: (chooser: Gtk.FontChooser) => Gtk.FontChooser.prototype.getFontMap.call(chooser) },
    { name: "vfuncGetFontMap", read: (chooser: Gtk.FontChooser) => chooser.vfuncGetFontMap() },
])("reads the font map that Gtk.FontChooser keeps with $name", async ({ read }) => {
    const chooser = new Gtk.FontChooserWidget();
    const fontMap = PangoCairo.FontMap.new();
    PangoCairo.FontMap.prototype.setResolution.call(fontMap, 123);
    Gtk.FontChooser.prototype.setFontMap.call(chooser, fontMap);

    const contents = await readAcrossCollections(
        () => read(chooser),
        (result) => PangoCairo.FontMap.prototype.getResolution.call(result),
    );

    expect(contents).toEqual(new Set([123]));
});

it.each([
    { name: "Gtk.FontDialog", owner: new Gtk.FontDialog() },
    { name: "Gtk.FontDialogButton", owner: new Gtk.FontDialogButton() },
])("reads the language that $name keeps", async ({ owner }) => {
    const german = Pango.Language.fromString("de");
    assert(german !== null);
    owner.setLanguage(german);

    const contents = await readAcrossCollections(
        () => owner.getLanguage(),
        (language) => language.toString(),
    );

    expect(contents).toEqual(new Set(["de"]));
});
