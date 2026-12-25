---
title: "Cairo"
description: "Use GTKX Cairo values in drawing callbacks, follow a widget's size, render images offscreen, turn a widget into a picture, print, and draw scenes from JSX."
---

# Cairo

`@gtkx/cairo` provides the drawing objects used by GTKX's native bindings. Projects created with `create-gtkx` already depend on it; otherwise, install it:

```bash
npm install @gtkx/cairo
```

For drawing techniques, use the [Cairo manual](https://www.cairographics.org/manual/); for available methods and types, see the [GTKX Cairo reference](/reference/@gtkx/cairo/).

## Draw in a widget

Add a `GtkDrawingArea` inside your application's JSX tree. Its `drawFunc` receives a managed Cairo context and the widget's current dimensions:

<<< @/figures/guide/cairo-circle.tsx [src/components/circle.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-cairo-circle-light.png" width="360" height="260" loading="lazy" alt="A window titled Cairo filled by a drawing area with a blue circle at its center." />
    <img class="result-dark" src="/figures/guide-cairo-circle-dark.png" width="360" height="260" loading="lazy" alt="A window titled Cairo filled by a drawing area with a blue circle at its center." />
    <figcaption>Captured from the sample above. The area fills the window, so the circle follows the callback's <code>width</code> and <code>height</code> rather than the requested 200 × 120.</figcaption>
</figure>

Draw only inside this callback: do not update widget properties or React state from it. Keep the context local to the callback: GTKX releases it when the callback returns, and any later call on it throws.

If drawing data changes in place, such as an `ImageSurface` that event handlers paint into, call `queueDraw()` on the area obtained through its `ref`. A re-render does not repaint it: the React Compiler, which GTKX enables [by default](/reference/@gtkx/config/index/type-aliases/Config#reactcompiler), keeps an inline callback until a value it reads changes, and the surface is still the same object. Use the callback's dimensions when drawing; `contentWidth` and `contentHeight` request a size, which can differ from the allocated space.

[Event controllers](/guide/jsx-elements#event-controllers) shows a drawing area that responds to clicks and scrolling.

## Follow the allocated size

A component that needs an area's size outside `drawFunc`, such as to place an overlay or to decide how many labels fit, keeps it in state from the area's `onResize` handler, which GTK runs each time the size changes:

<<< @/figures/guide/cairo-ruler.tsx [src/components/ruler.tsx]

Calling `getWidth()` during render does not work: the first render runs before GTK allocates the widget, and a new size does not render the component again. For a layout that changes at set widths, such as a sidebar that moves below the content, wrap it in an [`AdwBreakpointBin`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.BreakpointBin.html) whose breakpoints [set state from their `onApply` and `onUnapply` handlers](/guide/native-state#window-breakpoints). A [registered widget class](/guide/subclassing) receives its size in `vfuncSizeAllocate`.

## Draw text

Use Pango for application text. Inside `drawFunc`, create the layout with the widget's `createPangoLayout(text)`, which uses the widget's font, and draw it with PangoCairo:

```tsx
import * as PangoCairo from "@gtkx/gi/pangocairo";
import { GtkDrawingArea } from "@gtkx/jsx/gtk";

const Caption = () => (
    <GtkDrawingArea
        contentWidth={200}
        contentHeight={40}
        drawFunc={(area, cr) => {
            const layout = area.createPangoLayout("Mood this week");
            cr.moveTo(8, 8);
            PangoCairo.showLayout(cr, layout);
        }}
    />
);
```

`PangoCairo.createLayout(cr)` creates a layout with Pango's default font rather than the widget's, so text drawn with it does not match the rest of the interface. Use it for offscreen rendering, and set a font with `layout.setFontDescription()`; `widget.getPangoContext().getFontDescription()` returns the font a widget uses. The [PangoCairo documentation](https://docs.gtk.org/PangoCairo/) covers shaping, font fallback and layout; import its bindings from `@gtkx/gi/pangocairo`.

<span id="share-values-with-native-libraries"></span>GTK and PangoCairo return the same managed classes that you import from `@gtkx/cairo`, so pass them directly between APIs. The [`Context` reference](/reference/@gtkx/cairo/classes/Context) covers copying paths into other libraries, such as `Gsk.PathBuilder`, and the concrete class of `cr.getTarget()`.

## Render offscreen

An `ImageSurface` lets you draw without a widget. Create a context for it, then save the result:

```ts
import {
    Context,
    Format,
    ImageSurface,
    Status,
    statusToString,
} from "@gtkx/cairo";

const writeSwatch = (path: string): void => {
    const surface = new ImageSurface(Format.ARGB32, 256, 256);
    using cr = Context.create(surface);
    cr.setSourceRgb(0.9, 0.3, 0.2);
    cr.paint();

    const status = surface.writeToPng(path);
    if (status !== Status.SUCCESS) throw new Error(statusToString(status));
};
```

## Turn a widget into a picture

To copy a widget as a picture or save it as a PNG, draw it into a `Gdk.Texture` with the renderer of its window. A `Gtk.WidgetPaintable` holds the last frame the widget drew:

<<< @/figures/guide/cairo-widget-picture.tsx [src/components/year-card.tsx]

Pass `renderTexture` a viewport: without one, it crops the picture to what the widget draws, so the empty space around a label is missing. The picture has the scale you choose, whatever the display's scale is, and is transparent where the widget has no background.

Keep the paintable with the component, as here. One that you create only when you need the picture is empty while the widget waits to be drawn again, such as after a prop changed.

The clipboard needs the texture in [a value declared as `Gdk.Texture`](/guide/calling-native-apis#passing-a-gvalue). To save the picture instead, call the texture's `saveToPng(path)`, or `saveToPngBytes()` for the bytes of the PNG.

GTK draws only what an open window shows, so a hidden widget has no picture. Content made only for a picture must sit in an open window too, such as in a preview: a `GtkScrolledWindow` can scroll it out of sight, and the picture still holds all of it.

## Write pixels

`getData()` returns a copy of an image surface's pixels, and `setData()` copies them back and tells Cairo they changed. Both use the surface's own layout: rows start `getStride()` bytes apart, and an `ARGB32` pixel is a native-endian 32-bit word with premultiplied alpha:

```ts
import { Format, ImageSurface } from "@gtkx/cairo";

const createGradient = (width: number, height: number): ImageSurface => {
    const surface = new ImageSurface(Format.ARGB32, width, height);
    const data = surface.getData();
    const pixels = new Uint32Array(data.buffer);
    const wordsPerRow = surface.getStride() / 4;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const red = Math.round((255 * x) / width);
            const blue = Math.round((255 * y) / height);
            pixels[y * wordsPerRow + x] = (0xff << 24) | (red << 16) | blue;
        }
    }

    surface.setData(data);
    return surface;
};
```

Paint the surface in a `drawFunc` with `cr.setSourceSurface(surface, 0, 0)`. To animate it, write new pixels into the same surface and call `queueDraw()` on the area.

## Export to PDF, SVG and PostScript

`PdfSurface`, `SvgSurface` and `PsSurface` write what a context draws on them to a file, so the routine that paints a `GtkDrawingArea` can also export the drawing:

```ts
import { Context, PdfSurface, PsSurface, SvgSurface, type Surface } from "@gtkx/cairo";

const drawCard = (cr: Context): void => {
    cr.setSourceRgb(0.9, 0.3, 0.2);
    cr.rectangle(20, 20, 160, 60);
    cr.fill();
};

const exportCard = (surface: Surface): void => {
    using cr = Context.create(surface);
    drawCard(cr);
    surface.finish();
};

exportCard(new PdfSurface("card.pdf", 200, 100));
exportCard(new SvgSurface("card.svg", 200, 100));
exportCard(new PsSurface("card.ps", 200, 100));
```

Sizes are in points, 1/72 inch. Call `cr.showPage()` to start another page of a PDF or PostScript file, and `setSize()` before drawing on a page to change its size. `finish()` completes the file. The [`PdfSurface`](/reference/@gtkx/cairo/classes/PdfSurface), [`PsSurface`](/reference/@gtkx/cairo/classes/PsSurface) and [`SvgSurface`](/reference/@gtkx/cairo/classes/SvgSurface) references cover metadata, outlines, versions and units.

To get the bytes instead of a file, for the clipboard, a drag or a `Gio.File` without a local path, create the surface with `createForStream()`. It passes the output to a function as Cairo writes it:

```ts
import { Context, SvgSurface } from "@gtkx/cairo";

const svgBytes = (draw: (cr: Context) => void): Uint8Array => {
    const chunks: Uint8Array[] = [];
    const surface = SvgSurface.createForStream(
        (chunk) => chunks.push(chunk),
        200,
        100,
    );
    using cr = Context.create(surface);
    draw(cr);
    surface.finish();
    return Buffer.concat(chunks);
};
```

A photo painted on a PDF is stored as its pixels, which take many times the space of its JPEG file. Attach the file's bytes to the image surface with [`setMimeData()`](/reference/@gtkx/cairo/classes/Surface#setmimedata), and Cairo embeds them unchanged:

```ts
import { Context, Format, ImageSurface, PdfSurface } from "@gtkx/cairo";
import * as Gdk from "@gtkx/gi/gdk";
import { readFileSync } from "node:fs";

const texture = Gdk.Texture.newFromFilename("photo.jpg");
const [pixels] = new Gdk.TextureDownloader(texture).downloadBytes();
const photo = new ImageSurface(
    Format.ARGB32,
    texture.getWidth(),
    texture.getHeight(),
);
photo.setData(pixels.getData() ?? new Uint8Array());
photo.setMimeData("image/jpeg", readFileSync("photo.jpg"));

const pdf = new PdfSurface("photo.pdf", photo.getWidth(), photo.getHeight());
using cr = Context.create(pdf);
cr.setSourceSurface(photo, 0, 0);
cr.paint();
pdf.finish();
```

## Print

`Gtk.PrintOperation` shows GTK's print dialog and draws each page with Cairo. An operation runs once, so create one for each print. Set the page count in its `begin-print` handler, and draw each page in `draw-page`, where the print context gives you the page's Cairo context and size:

<<< @/figures/guide/cairo-print.tsx [src/components/print-button.tsx]

With `allowAsync`, `run` returns while the dialog is open and the operation's `done` signal reports the result; without it, `run` returns only once the dialog closes, and [Node's event loop waits until then](/guide/calling-native-apis#calls-that-run-their-own-main-loop). To write a PDF without the dialog, set the operation's `exportFilename` and run it with `Gtk.PrintOperationAction.EXPORT`. The [`GtkPrintOperation` documentation](https://docs.gtk.org/gtk4/class.PrintOperation.html) covers page setup, print settings and previews.

## Release contexts you create

A context obtained outside a draw callback holds its target surface until JavaScript garbage-collects it. This applies to the contexts from `Context.create(surface)` and from `snapshot.appendCairo(bounds)` in a widget's `vfuncSnapshot`, as well as those returned by other native calls. Declare the context with [`using`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/using) so it is released when its block exits; the offscreen example above does. To release it at another point, call `cr[Symbol.dispose]()`.

`using` has no effect inside a component or hook, including the event handlers and effects they declare: the React Compiler, which GTKX enables [by default](/reference/@gtkx/config/index/type-aliases/Config#reactcompiler), turns it into a `const` without a warning. Draw in a function declared outside the component, such as `writeSwatch` above, and call it from the handler.

Releasing them matters most for contexts created on every frame. Without releasing them, a widget that paints a canvas it keeps updating can grow to gigabytes before the garbage collector runs. [Subclassing](/guide/subclassing#draw-with-cairo-in-vfuncsnapshot) shows the pattern.

[`Symbol.dispose`](/reference/@gtkx/cairo/classes/Context#dispose) describes what a released context does.

## Draw many items from JSX

A widget that draws thousands of items, such as a diagram, a map or a design canvas, can take them as JSX children through a second React renderer. Each item is then a plain JavaScript object that the widget draws in `vfuncSnapshot`, rather than a GObject that GTKX creates and places. Install [`react-reconciler`](https://www.npmjs.com/package/react-reconciler) at the version `@gtkx/react` depends on, which `npm ls react-reconciler` shows, its types from `@types/react-reconciler`, and [`its-fine`](https://github.com/pmndrs/its-fine). The renderer keeps the items in a scene that the widget owns and asks the widget to draw again after each commit. Its `injectIntoDevTools()` call lets Fast Refresh update the components it draws. A declaration file adds its element to JSX:

::: code-group

<<< @/figures/guide/cairo-scene/renderer.ts [src/scene/renderer.ts]

<<< @/figures/guide/cairo-scene/scene-elements.d.ts [src/scene/scene-elements.d.ts]

<<< @/figures/guide/cairo-scene/scene-canvas.tsx [src/scene/scene-canvas.tsx]

:::

`SceneCanvas` renders the widget and, in a layout effect, renders its children into a root of the second renderer. The root updates synchronously, so the scene changes in the same frame as the rest of the window. A second renderer does not see the app's contexts, so `useContextBridge` from `its-fine` provides them again inside the root. The items then read props, state and contexts like any component, as each cell here reads the accent that `Board` provides outside the canvas:

<<< @/figures/guide/cairo-scene/board.tsx [src/scene/board.tsx]

Content that is rebuilt every frame from data that changes in place, such as map tiles or a large plot, stays in an imperative `vfuncSnapshot`, as in [Subclassing](/guide/subclassing#draw-with-cairo-in-vfuncsnapshot).

## Handle errors

Creating an image with an invalid size, loading a missing PNG, creating a PDF, SVG or PostScript file that cannot be opened, finishing one that could not be written, or a query that cannot return a value throws, while drawing operations keep Cairo's status model. Check `cr.status()` after drawing and the `Status` that operations such as `writeToPng` return, and use `statusToString` when presenting an error.
