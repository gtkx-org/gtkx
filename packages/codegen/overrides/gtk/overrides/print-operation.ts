import { getHandle, initializeWrapper, keepWrapper, t } from "@gtkx/runtime/internal";
import { PrintContext, PrintOperation } from "../gtk.js";

const surface = t.boxed("CairoSurface", {
    ownership: "borrowed",
    sharedLibrary: "libcairo-gobject.so.2",
    getTypeFnName: "cairo_gobject_surface_get_type",
});

const referenceSurface = t.bind("libcairo.so.2", "cairo_surface_reference", [surface], t.void);
const appDrawnContexts: WeakSet<PrintContext> = new WeakSet();
const methods: { setCairoContext: PrintContext["setCairoContext"] } = PrintContext.prototype;
const { setCairoContext } = methods;

/* TODO: GTK gives up the surface of a print preview once more than it may when it prints without the Print portal, which
 * ends the process. Give it a reference for that as soon as the preview can draw its pages. An app that shows the
 * preview itself draws on a surface of its own, which GTK leaves alone. Remove once every GTK release that GTKX supports
 * keeps to its own references, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/3568
 */
const keepPreviewSurface = (context: PrintContext): void => {
    if (!appDrawnContexts.has(context)) {
        referenceSurface(getHandle(context.getCairoContext().getTarget()));
    }
};

methods.setCairoContext = function (this: PrintContext, ...args): void {
    setCairoContext.apply(this, args);
    keepWrapper(this);
    appDrawnContexts.add(this);
};

Object.defineProperty(PrintOperation.prototype, initializeWrapper, {
    value: function (this: PrintOperation): void {
        this.on("ready", keepPreviewSurface);
    },
});
