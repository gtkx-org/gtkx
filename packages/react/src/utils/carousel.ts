import type * as Adw from "@gtkx/gi/adw";
import type * as Gtk from "@gtkx/gi/gtk";

const shownPages: WeakMap<Adw.Carousel, Gtk.Widget | undefined> = new WeakMap();
const pendingPages: WeakMap<Adw.Carousel, Gtk.Widget> = new WeakMap();
const formerIndices: WeakMap<Adw.Carousel, number> = new WeakMap();

const getCarouselPages = (carousel: Adw.Carousel): Gtk.Widget[] =>
    Array.from({ length: carousel.getNPages() }, (_, index) => carousel.getNthPage(index));

export { formerIndices, getCarouselPages, pendingPages, shownPages };
