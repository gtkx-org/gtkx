# @gtkx/vitest

Vitest plugin that runs GTK tests in isolated headless displays.

The Vitest plugin gives each worker a private Wayland display and D-Bus session. It requires Sway, `dbus-daemon`, and the native GTKX dependencies. Use `@gtkx/testing` to render and interact with widgets.

An app or a component library uses this plugin through `@gtkx/cli/vitest-plugin`, which adds the project's generated bindings, settings schemas and assets. Scaffolded projects are set up this way:

```ts
import gtkx from "@gtkx/cli/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
    plugins: [gtkx()],
});
```

The default export of `@gtkx/vitest` is the plugin alone, for a package that has none of these.

[Guide](https://gtkx.dev/guide/testing) · [API reference](https://gtkx.dev/reference/@gtkx/vitest/) · [GTKX](https://gtkx.dev)

GTKX requires Linux, Node.js, and the [native prerequisites](https://gtkx.dev/guide/getting-started#what-you-need).

[MPL-2.0](https://github.com/gtkx-org/gtkx/blob/main/LICENSE).
