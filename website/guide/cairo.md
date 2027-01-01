---
title: "Cairo"
description: "Draw in a widget, animate a drawing, render images offscreen, export and print, turn a widget into a picture, and draw scenes from JSX."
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

Cairo draws in black until you set a color. To follow the light and dark styles, set the widget's text color with `Gdk.cairoSetSourceRgba(cr, area.getColor())`.

Draw only inside this callback: do not update widget properties or React state from it.

If drawing data changes in place, such as an `ImageSurface` that event handlers paint into, call `queueDraw()` on the area obtained through its `ref`; a re-render does not repaint it. Use the callback's dimensions when drawing: `contentWidth` and `contentHeight` only request a size.

[Event controllers](/guide/jsx-elements#event-controllers) shows a drawing area that responds to clicks and scrolling.

## Draw in a registered widget

A [registered widget class](/guide/subclassing) that draws in its own `vfuncSnapshot` gets a context from `snapshot.appendCairo(bounds)`. Declare it with [`using`](/reference/@gtkx/cairo/classes/Context#dispose), so that it is released once the method has drawn:

```ts
import { type ImageSurface } from "@gtkx/cairo";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class CanvasBase extends Gtk.Widget {
    surface: ImageSurface | null = null;

    override vfuncSnapshot(snapshot: Gtk.Snapshot): void {
        using cr = snapshot.appendCairo(
            new Graphene.Rect().init(0, 0, this.getWidth(), this.getHeight()),
        );
        if (this.surface) {
            cr.setSourceSurface(this.surface, 0, 0);
            cr.paint();
        }
    }
}

const Canvas = registerClass(CanvasBase, { typeName: "ExampleCanvas" });
```

## Animate a drawing

[`useTickCallback`](/reference/@gtkx/react/index/functions/useTickCallback) runs a function before each frame while the component is mounted. Advance the drawing there and call `queueDraw()`. Pass `null` instead of the widget to stop:

```tsx [src/components/orbit.tsx]
import * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkDrawingArea } from "@gtkx/jsx/gtk";
import { useTickCallback } from "@gtkx/react";
import { useRef, useState } from "react";

export const Orbit = ({ isRunning }: { isRunning: boolean }) => {
    const [area, setArea] = useState<Gtk.DrawingArea | null>(null);
    const angle = useRef(0);

    useTickCallback(isRunning ? area : null, (widget, clock) => {
        angle.current = Number(clock.getFrameTime()) / 1_000_000;
        widget.queueDraw();
    });

    return (
        <GtkDrawingArea
            ref={setArea}
            contentWidth={96}
            contentHeight={96}
            drawFunc={(widget, cr, width, height) => {
                Gdk.cairoSetSourceRgba(cr, widget.getColor());
                cr.arc(
                    width / 2 + 32 * Math.cos(angle.current),
                    height / 2 + 32 * Math.sin(angle.current),
                    6,
                    0,
                    2 * Math.PI,
                );
                cr.fill();
            }}
        />
    );
};
```

## Follow the allocated size

A component that needs an area's size outside `drawFunc`, such as to place an overlay, keeps it in state from the area's `onResize` handler:

<<< @/figures/guide/cairo-ruler.tsx [src/components/ruler.tsx]

Calling `getWidth()` during render does not work: the first render runs before GTK allocates the widget, and a new size does not render the component again. For a layout that changes at set widths, use [breakpoints](/guide/adaptive-layouts#window-breakpoints).

## Draw text

Use Pango for application text. Inside `drawFunc`, create the layout with the widget's `createPangoLayout(text)`, which uses the widget's font, and draw it with PangoCairo:

```tsx
import * as Gdk from "@gtkx/gi/gdk";
import * as PangoCairo from "@gtkx/gi/pangocairo";
import { GtkDrawingArea } from "@gtkx/jsx/gtk";

const Caption = () => (
    <GtkDrawingArea
        contentWidth={200}
        contentHeight={40}
        drawFunc={(area, cr) => {
            const layout = area.createPangoLayout("Mood this week");
            Gdk.cairoSetSourceRgba(cr, area.getColor());
            cr.moveTo(8, 8);
            PangoCairo.showLayout(cr, layout);
        }}
    />
);
```

<span id="share-values-with-native-libraries"></span>The [PangoCairo documentation](https://docs.gtk.org/PangoCairo/) covers fonts, shaping and layout.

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

<span id="release-contexts-you-create"></span>Declare a context you create with [`using`](/reference/@gtkx/cairo/classes/Context#dispose), which releases it, in a function outside the component, as `writeSwatch` does.

## Write pixels

[`getData()`](/reference/@gtkx/cairo/classes/ImageSurface#getdata) copies the pixels of an image surface out, and [`setData()`](/reference/@gtkx/cairo/classes/ImageSurface#setdata) copies them back:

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
import {
    Context,
    PdfSurface,
    PsSurface,
    SvgSurface,
    type Surface,
} from "@gtkx/cairo";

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

The [`PdfSurface`](/reference/@gtkx/cairo/classes/PdfSurface), [`PsSurface`](/reference/@gtkx/cairo/classes/PsSurface) and [`SvgSurface`](/reference/@gtkx/cairo/classes/SvgSurface) references cover page sizes, further pages and metadata. To get the bytes instead of a file, create the surface with [`createForStream()`](/reference/@gtkx/cairo/classes/SvgSurface#createforstream). To keep a photo's JPEG file small in a PDF, attach its bytes with [`setMimeData()`](/reference/@gtkx/cairo/classes/Surface#setmimedata).

## Print

`Gtk.PrintOperation` shows GTK's print dialog and draws each page with Cairo. An operation runs once, so create one for each print. Set the page count in its `begin-print` handler, and draw each page in `draw-page`, where the print context gives you the page's Cairo context and size:

<<< @/figures/guide/cairo-print.tsx [src/components/print-button.tsx]

With `allowAsync`, `run` returns while the dialog is open. Without it, [timers and requests stop](/guide/troubleshooting#timers-and-requests-stop-while-a-print-dialog-is-open) until the dialog closes. The [`GtkPrintOperation` documentation](https://docs.gtk.org/gtk4/class.PrintOperation.html) covers page setup, print settings, previews and printing to a PDF file.

## Turn a widget into a picture

To copy a widget as a picture or save it as a PNG, draw it into a `Gdk.Texture` with the renderer of its window. A `Gtk.WidgetPaintable` holds the last frame the widget drew:

<<< @/figures/guide/cairo-widget-picture.tsx [src/components/year-card.tsx]

Pass `renderTexture` a viewport: without one, it crops the picture to what the widget draws.

Keep the paintable with the component, as here. One that you create only when you need the picture is empty while the widget waits to be drawn again, such as after a prop changed.

A widget that mounts only for its picture, such as an invoice, has none until GTK has drawn it, which is after `useAfterLayout` runs. Draw the picture when the paintable emits `invalidate-contents` and its snapshot has a node, because the first of these signals come before the widget is drawn.

Without [Glitter](/guide/configuration-and-codegen#gtk-from-glitter), pass the clipboard [a value declared as `Gdk.Texture`](/guide/calling-native-apis#passing-a-gvalue). To save the picture instead, call the texture's `saveToPng(path)`, or `saveToPngBytes()` for the bytes of the PNG.

GTK draws only what an open window shows, so a hidden widget has no picture.

## Draw many items from JSX

A widget that draws thousands of items, such as a diagram or a map, can take them as JSX children through a second React renderer. Each item is then a plain JavaScript object that the widget draws in `vfuncSnapshot`, rather than a GObject. Install [`react-reconciler`](https://www.npmjs.com/package/react-reconciler) at the version `@gtkx/react` depends on, which `npm ls react-reconciler` shows, `@types/react-reconciler`, [`its-fine`](https://github.com/pmndrs/its-fine) and [`react-error-boundary`](https://github.com/bvaughn/react-error-boundary). Then write the renderer, the declaration of its element, and the component that hosts it:

::: code-group

<<< @/figures/guide/cairo-scene/renderer.ts [src/scene/renderer.ts]

<<< @/figures/guide/cairo-scene/scene-elements.d.ts [src/scene/scene-elements.d.ts]

<<< @/figures/guide/cairo-scene/scene-canvas.tsx [src/scene/scene-canvas.tsx]

:::

`SceneCanvas` renders its children into a root of the second renderer, which updates the scene in the same frame as the rest of the window. The renderer's `injectIntoDevTools()` call lets Fast Refresh update the components it draws. A second renderer does not see the app's contexts, so `useContextBridge` from `its-fine` provides them again inside the root. The items then read props, state and contexts like any component:

<<< @/figures/guide/cairo-scene/board.tsx [src/scene/board.tsx]

Content that is rebuilt every frame from data that changes in place, such as map tiles or a large plot, is better drawn [in a registered widget](#draw-in-a-registered-widget).

## Handle errors

Constructors and loaders throw, while drawing operations keep Cairo's status model. Check `cr.status()` after drawing, and the `Status` that `writeToPng` returns.
