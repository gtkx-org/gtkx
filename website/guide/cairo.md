---
title: "Cairo"
description: "Use GTKX Cairo values in drawing callbacks and render images offscreen."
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

If drawing data changes without replacing the callback, call `queueDraw()` on the area obtained through its `ref`. Use the callback's dimensions when drawing; `contentWidth` and `contentHeight` request a size, which can differ from the allocated space.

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

## Release contexts you create

A context obtained outside a draw callback holds its target surface until JavaScript garbage-collects it. This applies to the contexts from `Context.create(surface)` and from `snapshot.appendCairo(bounds)` in a widget's `vfuncSnapshot`, as well as those returned by other native calls. Declare the context with [`using`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/using) so it is released when its block exits; the offscreen example above does. To release it at another point, call `cr[Symbol.dispose]()`.

Releasing them matters most for contexts created on every frame. Without releasing them, a widget that paints a canvas it keeps updating can grow to gigabytes before the garbage collector runs. [Subclassing](/guide/subclassing#draw-with-cairo-in-vfuncsnapshot) shows the pattern.

[`Symbol.dispose`](/reference/@gtkx/cairo/classes/Context#dispose) describes what a released context does.

## Handle errors

Creating an image with an invalid size, loading a missing PNG, or a query that cannot return a value throws, while drawing operations keep Cairo's status model. Check `cr.status()` after drawing and the `Status` that operations such as `writeToPng` return, and use `statusToString` when presenting an error.
