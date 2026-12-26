# @gtkx/testing

Test GTKX apps against real GTK widgets.

Render components, query widgets by accessible role or name, drive pointer and keyboard input, and capture screenshots. Use the GTKX Vitest plugin to provide the headless display and global test hooks. With that setup, importing this package registers widget matchers and automatic cleanup.

Apps created with `npm create gtkx` already depend on this package. Otherwise:

```sh
npm install -D @gtkx/testing vitest
```

[Guide](https://gtkx.dev/guide/testing) · [API reference](https://gtkx.dev/reference/@gtkx/testing/) · [GTKX](https://gtkx.dev)

GTKX requires Linux, Node.js, and the [native prerequisites](https://gtkx.dev/guide/getting-started#what-you-need).

[MPL-2.0](https://github.com/gtkx-org/gtkx/blob/main/LICENSE).
