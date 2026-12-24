import type * as Adw from "@gtkx/gi/adw";
import type * as Gtk from "@gtkx/gi/gtk";

/** The page each carousel last came to rest on, or the one GTKX scrolls it to. */
const shownPages: WeakMap<Adw.Carousel, Gtk.Widget | undefined> = new WeakMap();

/** The index of the page each carousel showed before its pages changed, until GTK lays out the new ones. */
const formerIndices: WeakMap<Adw.Carousel, number> = new WeakMap();

const getCarouselPages = (carousel: Adw.Carousel): Gtk.Widget[] =>
    Array.from({ length: carousel.getNPages() }, (_, index) => carousel.getNthPage(index));

export { formerIndices, getCarouselPages, shownPages };
