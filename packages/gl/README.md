# @gtkx/gl

OpenGL and OpenGL ES bindings for GTK GL areas in GTKX.

Render with `GtkGLArea` using bindings generated from the Khronos registry's OpenGL 4.6 core profile, and the OpenGL ES names that WebGL 2's `getParameter` reads. An area gets an OpenGL ES context when the driver supports one, unless its `allowedApis` asks for desktop OpenGL, and the commands that work depend on that API, the device and the driver. Calls require a current GL context.

In an existing GTKX app:

```sh
npm install @gtkx/gl
```

[Guide](https://gtkx.dev/guide/opengl) · [API reference](https://gtkx.dev/reference/@gtkx/gl/) · [GTKX](https://gtkx.dev)

GTKX requires Linux, Node.js, and the [native prerequisites](https://gtkx.dev/guide/getting-started#what-you-need).

[MPL-2.0](https://github.com/gtkx-org/gtkx/blob/main/LICENSE).
