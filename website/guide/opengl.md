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

GTK gives a `GtkGLArea` an OpenGL ES context when the driver supports one, unless its `allowedApis` asks for desktop OpenGL. In that context a `#version 330 core` shader does not compile, and commands that only desktop OpenGL has fail: `polygonMode`, for example, only records `INVALID_OPERATION`. Write shaders in GLSL ES, as in `#version 300 es`, or pass `allowedApis={Gdk.GLAPI.GL}` for desktop OpenGL.

## Draw in a widget

Place a `GtkGLArea` inside your application's JSX tree. Its `onRender` handler runs with the area's GL context and framebuffer ready for drawing:

<<< @/figures/guide/opengl-color-area.tsx [src/color-area.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-opengl-color-area-light.png" width="360" height="260" loading="lazy" alt="A window titled OpenGL whose content area is filled with a flat mid gray." />
    <img class="result-dark" src="/figures/guide-opengl-color-area-dark.png" width="360" height="260" loading="lazy" alt="A window titled OpenGL whose content area is filled with a flat mid gray." />
    <figcaption>Captured from the sample above. The handler clears the framebuffer to gray, and GTK draws it below the header bar.</figcaption>
</figure>

For complete shader and geometry setup, see the [GLArea, Gears and Shadertoy examples](https://github.com/gtkx-org/gtkx/tree/v2.11.0/examples/gtk-demo/src/demos/opengl).

## Compile a shader

OpenGL does not throw when a shader fails to compile or a program fails to link. Check the status of each, and read the driver's message from its log:

```ts [src/shaders.ts]
import * as gl from "@gtkx/gl";

const attachShader = (program: number, type: number, source: string): void => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, 1, [source], null);
    gl.compileShader(shader);

    if (!gl.getShaderiv(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader));
    }

    gl.attachShader(program, shader);
    gl.deleteShader(shader);
};

export const createProgram = (vertex: string, fragment: string): number => {
    const program = gl.createProgram();
    attachShader(program, gl.VERTEX_SHADER, vertex);
    attachShader(program, gl.FRAGMENT_SHADER, fragment);
    gl.linkProgram(program);

    if (!gl.getProgramiv(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program));
    }

    return program;
};
```

The message gives the line of the shader's source, as in ``0:5(40): error: `tint' undeclared`` for line 5. Call `createProgram` in `onRealize`, and delete the program in `onUnrealize`, as the next section shows for a buffer.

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

See [GTK's GLArea documentation](https://docs.gtk.org/gtk4/class.GLArea.html) for the native lifecycle and context options.

Fast Refresh keeps a realized area, so after you edit the code that `onRealize` runs, or a shader source it compiles, the area keeps drawing with the objects it built before. Add a `// @refresh reset` comment to the module that renders the area, and each edit replaces the area. React ignores the comment for a component that calls no hook.

## Request another frame

Changing `onRender` requests a new frame, including when a render supplies a new handler. Do not set state from `onRender` that the handler also reads: each update supplies a new handler, which requests another frame. If the scene changes without replacing the handler, for example through a ref, call `queueRender()` on the area obtained through its `ref`.

For continuous animation, advance the scene and call `queueRender()` from a [tick callback](https://docs.gtk.org/gtk4/method.Widget.add_tick_callback.html). [`useTickCallback`](/reference/@gtkx/react/index/functions/useTickCallback) runs one while the area is mounted:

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

## Render to a framebuffer of your own

<span id="read-state-and-results-back"></span>Return to the area's framebuffer and viewport after an offscreen pass, because GTK sets the viewport only when the area's size changes. The area's framebuffer is not framebuffer 0, so read its name with [`gl.getParameter`](/reference/@gtkx/gl/functions/getParameter) first:

```ts
const renderOffscreen = (width: number, height: number) => {
    const size = Math.min(width, height, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const [x, y, w, h] = gl.getParameter(gl.VIEWPORT);
    const framebuffer = gl.genFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, size, size);
    // … attach a size × size target, draw and read the pixels …
    gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
    gl.viewport(x, y, w, h);
    gl.deleteFramebuffer(framebuffer);
};
```

## Find out why a call failed

Enable `DEBUG_OUTPUT` and read the messages the driver logged with `gl.getDebugMessageLog()`:

```ts
gl.enable(gl.DEBUG_OUTPUT);
gl.uniform3f(0, 1, 2, 3);
for (const { message } of gl.getDebugMessageLog()) {
    console.warn(message);
}
```

<span id="show-an-error"></span>When the context cannot be created, the area shows the reason, and `area.getError()` returns it.
