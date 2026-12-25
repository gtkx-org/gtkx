---
title: "OpenGL"
description: "Use GTKX's OpenGL bindings inside a GtkGLArea."
---

# OpenGL

`@gtkx/gl` provides OpenGL bindings for drawing inside a `GtkGLArea`. `create-gtkx` projects don't include it; install it:

```bash
npm install @gtkx/gl
```

<span id="use-the-bindings"></span>Use the Khronos [OpenGL ES](https://registry.khronos.org/OpenGL-Refpages/es3/) and [OpenGL](https://registry.khronos.org/OpenGL-Refpages/gl4/) references for the rendering API and the [GTKX GL reference](/reference/@gtkx/gl/) for how its names and types map to the bindings, as in `gl.compileShader` and `gl.TRIANGLES`.

GTK gives a `GtkGLArea` an OpenGL ES context when the driver supports one, unless its `allowedApis` asks for desktop OpenGL. In that context a `#version 330 core` shader does not compile, and commands that only desktop OpenGL has, such as `polygonMode`, only record `INVALID_OPERATION`. Write shaders in GLSL ES, as in `#version 300 es`, or pass `allowedApis={Gdk.GLAPI.GL}` for desktop OpenGL.

## Draw in a widget

Place a `GtkGLArea` inside your application's JSX tree. Its `onRender` handler runs with the area's GL context and framebuffer ready for drawing:

<<< @/figures/guide/opengl-color-area.tsx [src/color-area.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-opengl-color-area-light.png" width="360" height="260" loading="lazy" alt="A window titled OpenGL whose content area is filled with a flat mid gray." />
    <img class="result-dark" src="/figures/guide-opengl-color-area-dark.png" width="360" height="260" loading="lazy" alt="A window titled OpenGL whose content area is filled with a flat mid gray." />
    <figcaption>Captured from the sample above. The handler clears the framebuffer to gray, and GTK draws it below the header bar.</figcaption>
</figure>

Like every signal handler, `onRender` also receives the area as its last argument (see [Props, signals and notifications](/guide/jsx-elements#props-signals-and-notifications)).

For complete shader and geometry setup, see the [GLArea, Gears and Shadertoy examples](https://github.com/gtkx-org/gtkx/tree/v2.10.0/examples/gtk-demo/src/demos/opengl).

## Manage context resources

Create GL objects in `onRealize` and delete them in `onUnrealize`, making the area's context current first in both. Realization follows the native widget's lifecycle, so it can happen after the React component mounts. Keep the object names in refs:

```tsx
import * as gl from "@gtkx/gl";
import { GtkGLArea } from "@gtkx/jsx/gtk";
import { useRef } from "react";

export const BufferArea = () => {
    const buffer = useRef<number | null>(null);

    return (
        <GtkGLArea
            hexpand
            vexpand
            onRealize={(area) => {
                area.makeCurrent();
                if (area.getError()) {
                    return;
                }
                buffer.current = gl.genBuffer();
            }}
            onUnrealize={(area) => {
                area.makeCurrent();
                if (buffer.current !== null) {
                    gl.deleteBuffer(buffer.current);
                    buffer.current = null;
                }
            }}
        />
    );
};
```

`onRender` and `onResize` already run with the context current. Call `makeCurrent()` before issuing GL commands from other handlers. GTK sets the viewport when the area resizes; use `onResize` for other size-dependent state, such as a camera's aspect ratio. GTK calls `onRender` right after `onResize`, before React commits, so keep that state in a ref or set it inside [`flushSync`](/reference/@gtkx/react/index/functions/flushSync).

Configure the context through JSX before realization. Use `area.getApi()` to choose rendering code compatible with the context that was created. A realized area keeps its context: GTK rejects a later `allowedApis` change with a critical, including one made by editing the prop while `gtkx dev` runs. To switch APIs, give the area a React `key` that changes with `allowedApis`, so React replaces it with a new area. See [GTK's GLArea documentation](https://docs.gtk.org/gtk4/class.GLArea.html) for the native lifecycle and context options.

Fast Refresh keeps a realized area, so after you edit the code that `onRealize` runs, or a shader source it compiles, the area keeps drawing with the objects it built before. Add a `// @refresh reset` comment to the module that renders the area. Each edit to that module, or to a module it imports, then replaces the area, which runs `onUnrealize` and `onRealize` again and resets the state of the module's components.

## Request another frame

Changing `onRender` requests a new frame, including when a render supplies a new handler. Do not update React state from `onRender`: the update supplies a new handler, which requests another frame. If the scene changes without replacing the handler, for example through a ref, call `queueRender()` on the area obtained through its `ref`.

For continuous animation, advance the scene and call `queueRender()` from a [tick callback](https://docs.gtk.org/gtk4/method.Widget.add_tick_callback.html). [`useTickCallback`](/guide/native-state#running-code-every-frame) runs one while the area is mounted:

```tsx
import * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";
import * as gl from "@gtkx/gl";
import { GtkGLArea } from "@gtkx/jsx/gtk";
import { useTickCallback } from "@gtkx/react";
import { useRef, useState } from "react";

export const PulsingArea = () => {
    const [area, setArea] = useState<Gtk.GLArea | null>(null);
    const seconds = useRef(0);

    useTickCallback(area, (widget, clock) => {
        seconds.current = Number(clock.getFrameTime()) / 1_000_000;
        widget.queueRender();
    });

    return (
        <GtkGLArea
            ref={setArea}
            hexpand
            vexpand
            onRender={() => {
                const red = 0.5 + 0.5 * Math.sin(seconds.current);
                gl.clearColor(red, 0.5, 0.5, 1);
                gl.clear(gl.COLOR_BUFFER_BIT);
                return Gdk.EVENT_STOP;
            }}
        />
    );
};
```

## Read state and results back

`gl.getParameter` reads context state and implementation limits, as WebGL 2 does, and its result's type follows the name: a number, a boolean, a `bigint` for a 64-bit limit, a string or a typed array. Object bindings are object names, 0 when nothing is bound. Use it to clamp an offscreen render to the device's limit and to return to the area's framebuffer afterwards:

```ts
const renderOffscreen = (width: number, height: number) => {
    const size = Math.min(width, height, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const framebuffer = gl.genFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    // … attach a size × size target, draw and read the pixels …
    gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
    gl.deleteFramebuffer(framebuffer);
};
```

`gl.getIndexedParameter` reads one element of indexed state, such as the buffer bound to a uniform buffer binding point. Both throw a `RangeError` for a name they do not read; `ParameterValues` and `IndexedParameterValues` in the [GTKX GL reference](/reference/@gtkx/gl/) list the names they read.

`gl.getBufferSubData` copies a buffer's contents into a typed array on desktop OpenGL and on OpenGL ES, the API a `GtkGLArea` uses by default, so results a shader writes to a buffer, such as a compute shader's storage buffer, can come back to JavaScript.

While a buffer is bound to `PIXEL_PACK_BUFFER` or `PIXEL_UNPACK_BUFFER`, pixel reads and uploads such as `gl.readPixels` and `gl.texSubImage2D` take a byte offset into that buffer in place of a typed array, as in WebGL 2, and `null` stands for offset 0. They throw a `RangeError` for a typed array while such a buffer is bound, and for an offset while none is bound or when the transfer runs past the buffer's end. Several frames can then be read into one staging buffer without a copy after each read:

```ts
gl.bindBuffer(gl.PIXEL_PACK_BUFFER, staging);
gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, frame * frameBytes);
```

`gl.getQueryObjectuiv` and the other query result readers throw a `RangeError` while a buffer is bound to `QUERY_BUFFER`.

To find out why a call failed, enable `DEBUG_OUTPUT` and read the messages the driver logged with `gl.getDebugMessageLog()`, which empties the log and returns each message with its source, type, identifier and severity:

```ts
gl.enable(gl.DEBUG_OUTPUT);
gl.uniform3f(0, 1, 2, 3);
for (const { message } of gl.getDebugMessageLog()) {
    console.warn(message);
}
```

## Show an error

Pass a `GLib.Error` to `area.setError()` to display an error inside the widget, and pass `null` to clear it after recovery. Context initialization failures are available through `area.getError()`. See [Error Handling](/guide/error-handling) for errors raised by binding calls.
