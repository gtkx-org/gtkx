---
title: "Configuration and Codegen"
description: "Configure a GTKX project and generate its bindings."
---

# Configuration and Codegen

`gtkx.config.ts` identifies your application and selects the libraries GTKX generates bindings for. GTKX 2 includes Adwaita and GTK by default. For resource imports, see [Assets](/guide/assets); for native type wrappers, see [Native Values](/guide/native-values).

## The config file

Create `gtkx.config.ts` in the project root:

```ts
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.Tasks",
});
```

List additional libraries by GIR name and version, for example `libraries: ["WebKit-6.0"]`. Codegen starts from `Adw-1` and follows its GIR dependencies, including `Gtk-4.0`. Omit these two entries from `libraries`; listing them explicitly is an error.

`defineConfig` provides editor completion. The CLI validates the configuration when it loads it. An application's ID uses a reverse-DNS name such as `com.example.Tasks`; `gtkx dev`, `gtkx build` and `gtkx deploy` stop when it is missing. Only a package that is not an application, such as a [component library](/guide/workspaces#component-libraries), leaves it out.

Configuration modules and their local imports use ESM. Use `.ts`, `.mts`, `.js`, or `.mjs` files with `import` and `export`; TypeScript configuration runs through Node's native type stripping and must use erasable syntax. JSON, JSONC, JSON5, YAML, and TOML configuration files are also supported.

`gtkx dev` watches the config and the local dependencies it loads, including shared config layers and imported data, and the GIR files the bindings were generated from, such as a library built alongside the app into a `girPath` directory. Changes regenerate bindings and restart the app. If a reload fails, the current app keeps running until the configuration is fixed; creating a missing imported file also triggers another attempt.

Install the corresponding GIR files before generating bindings. Use `girPath` when they live outside the standard search directories; relative paths start at the project root. Supplying a newer GIR file changes the declarations, not the library that runs your app.

At run time the dynamic linker loads each library by the `shared-library` name its GIR file records, so a library built alongside the app has to be installed or on the linker's search path. Point `LD_LIBRARY_PATH` at its build directory for `gtkx dev`, `gtkx build` output and Vitest, as `meson devenv` does; a library the linker cannot find fails with the linker's reason, such as `cannot open shared object file`.

### Other settings {#every-option}

Use the [configuration reference](/reference/@gtkx/config/index/type-aliases/Config) for available settings. The React Compiler is enabled by default; `reactCompiler: false` disables it. Application icons and package metadata are covered in [Deploying](/guide/deploying), and agent tool settings in [MCP](/guide/mcp).

`$development` and `$production` blocks override settings in one mode. `gtkx dev` runs in development mode; `gtkx build` and `gtkx deploy` run in production mode:

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    $development: { applicationId: "com.example.Tasks.Devel" },
});
```

The app reads the resolved application ID from `virtual:gtkx-config`, a module GTKX generates from the config file. Under `gtkx dev` it holds the `$development` value. The scaffold's `src/gtkx-env.d.ts` types the module:

```ts
import { applicationId } from "virtual:gtkx-config";
```

For shared configuration, `mergeConfig(base, override)` applies the override over the base; arrays concatenate with override entries first.

### Selecting another configuration

`gtkx dev`, `gtkx codegen`, `gtkx build`, `gtkx deploy` and `gtkx storybook` accept [`--config`](/guide/cli#gtkx-dev):

```bash
gtkx dev --config gtkx.enterprise.config.ts
gtkx build --config gtkx.enterprise.config.ts
```

The path is relative to the project root selected by [`--cwd`](/guide/cli#gtkx-dev) and must stay inside it. For tests, pass the same path as `gtkx({ configFile: "gtkx.enterprise.config.ts" })` in `vitest.config.ts`.

Builds use the selected configuration throughout generation and bundling. `gtkx deploy --skip-build --config ...` rejects a bundle created with another config file or different production settings.

### Environment files

`gtkx dev`, `gtkx build` and Vitest read [Vite's environment files](https://vite.dev/guide/env-and-mode#env-files) from the project directory: `.env`, `.env.local`, `.env.[mode]` and `.env.[mode].local`, where the mode is `development` for `gtkx dev`, `production` for `gtkx build` and `test` for Vitest. Variables whose names start with `VITE_` appear on `import.meta.env`; the others stay out of the app.

```ini [.env]
VITE_REPORT_URL=https://reports.example.com/submit
```

```ts
const endpoint = import.meta.env.VITE_REPORT_URL;
```

The scaffold's `src/gtkx-env.d.ts` types `import.meta.env`, including `MODE`, `DEV` and `PROD`. Declare your own variables there:

```ts [src/gtkx-env.d.ts]
interface ImportMetaEnv {
    readonly VITE_REPORT_URL: string;
}
```

Only the project directory is read. A `.env` at the root of a workspace does not apply to the apps in it, and no setting moves the directory; keep each app's files next to its `gtkx.config.ts`. Editing them restarts the app under `gtkx dev`.

`gtkx build` writes each value into `dist/bundle.mjs` as text, so it ships in every package `gtkx deploy` makes and cannot be changed on an installed app. Never put secrets in these files: anyone with the package can read them. Read settings that differ per machine or per run from `process.env` when the app runs.

### Future flags

The `future` block opts into behavior that becomes the default in the next major version, so you can move to it one change at a time. Every flag is off by default.

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    future: { v3ControlledRestore: true },
});
```

- **`v3ControlledRestore`**: keeps props that hold state the user edits at the value the app renders, as React DOM does for a controlled input. When the user, or GTK itself, changes one of these values, GTKX restores the rendered value before the next frame, unless a handler renders the new value or another one, such as uppercased text. Rendering the element again also resets a widget that holds another value. Leaving the prop out, or passing `undefined`, leaves the value to the widget; removing the prop keeps the value the widget holds.

  The flag covers `text` on editable widgets such as `GtkEntry` and `AdwEntryRow` and on text buffers such as `GtkTextBuffer` and `GtkSourceBuffer`, `active` on `GtkCheckButton`, `GtkToggleButton`, `GtkSwitch` and `AdwSwitchRow`, `value` on `GtkSpinButton`, `GtkAdjustment` and `AdwSpinRow`, `selected` on `GtkDropDown`, `AdwComboRow` and `AdwSidebar`, `expanded` on `GtkExpander` and `AdwExpanderRow`, `enableExpansion` on `AdwExpanderRow`, `page` on `GtkNotebook`, `visiblePageName` on `AdwPreferencesDialog` and `AdwPreferencesWindow`, and `position` on `GtkPaned`. A `value` on the adjustment of a scrolled window therefore fixes its scroll position. A pane's `position` stays within the range its size allows: a position out of reach settles on the nearest one the pane accepts, and the pane returns to the rendered position once it has room. Without the flag, these props are written only when their rendered value changes, so a change the handler ignores stays, and leaving a prop out resets some of them to their default.

  The flag also covers `visible` on windows and popovers and `active` on `GtkMenuButton`. When the user closes a window rendered with `visible`, GTKX refuses the close once `onCloseRequest` has run, so the window stays open until the app renders `visible={false}`, which hides it without destroying it. A popover or menu the user dismisses opens again unless a handler renders it closed. [Closing](/guide/modals-and-portals#closing) describes both. Without the flag, the user's close destroys a window even while the app renders it, and a dismissed popover stays closed.

  Render the new value while the handler runs. An update made later, after an `await`, inside `startTransition`, or from a signal GTK delays, comes after the restore, so the widget shows the old value until it commits. On a `GtkSearchEntry`, update `text` from `onChanged`: `onSearchChanged` runs after GTK's search delay, so every keystroke is restored before it arrives.

  A text buffer keeps its undo history: the text GTKX writes back after an edit, whether it restores the old text or shows text the handler transformed, is recorded as an edit instead of clearing the history. Text the app renders on its own, such as a newly opened file, still replaces the history. A handler that rewrites or rejects text blocks Undo at that edit, as a controlled input that rewrites its value does in a browser.

  Development builds warn about two mistakes the flag exposes. An element that passes one of these props without a handler that reports its change, such as `onChanged` or `onNotifyText` for `text`, ignores the user; elements the user cannot change anyway stay quiet, such as an insensitive widget, an entry or text view rendered `editable={false}` or an expander row without its enable switch, and so do adjustments, whose changes the widget using them reports. An element that switches one of these props between given and left out while it stays mounted changes between controlled and uncontrolled. A window that passes `visible` without setting it to `false` from `onCloseRequest` can no longer be closed by the user. Update the value from the handler, pass a starting value through the prop's `default*` counterpart, such as `defaultText`, or leave the prop out.

## What codegen emits

Run generation after installing dependencies or changing the configured libraries:

```bash
gtkx codegen
```

GTKX generates modules under `node_modules/.gtkx` and links them as `@gtkx/gi` and `@gtkx/jsx`. They belong to the project and are not separate npm dependencies. `gtkx dev`, `gtkx build` and the Vitest plugin also generate them when they are missing or out of date.

Codegen writes them into the `node_modules` the GTKX packages are installed in. Node resolves the imports of each GTKX package from its real location, so codegen stops with an error when a GTKX package that imports the bindings cannot reach them from there: when it is linked from another directory, as `npm link`, `pnpm link` and npm `file:` dependencies on a directory install it, or installed in an ancestor directory's `node_modules`. Install the GTKX packages with the package manager's default layout instead, from a registry or from packed tarballs.

Both packages always describe the same libraries. A project without `@gtkx/react` gets only `@gtkx/gi`, and its `@gtkx/jsx` comes back once `@gtkx/react` is installed again. Projects that resolve the same dependency directory share their generated bindings, as described in [Shared bindings](/guide/workspaces#shared-bindings).

Import classes, enums, and functions from GI modules, and elements from JSX modules:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { AdwHeaderBar } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";
```

Both packages use namespace subpaths; neither has a bare root import. Use [`@gtkx/cairo`](/guide/cairo) for Cairo.

Leave generation enabled for an ordinary application. `codegen: false` is for projects that reuse an installed binding store. If a generated store needs rebuilding, run [`gtkx codegen --force`](/guide/cli#gtkx-codegen) in the project that generates it.

Concurrent generation waits up to ten minutes for each binding-store lock. Use [`gtkx codegen --lock-timeout 900000`](/guide/cli#gtkx-codegen) to change that wait in milliseconds, or pass `lockTimeoutMs` to the `@gtkx/codegen` `runCodegen` API.

### Library initialization

Importing a namespace initializes its library. When its GIR declares a top-level `init` function that can be called without arguments, such as `Gtk.init()`, `Adw.init()`, `GtkSource.init()` or `Gst.init()`, the namespace calls it as it loads, before any namespace that depends on it. GStreamer apps can therefore import `@gtkx/gi/gst` and plugin namespaces such as `@gtkx/gi/gstpbutils` in any order without calling `Gst.init()` first. A later `Gst.init(argv)` call does nothing, so pass GStreamer options through environment variables such as `GST_DEBUG`. Library teardown functions such as `GtkSource.finalize()` are never called; the process releases the libraries when it exits.

### Production bindings

Production builds remove unused generated classes. Import a class as a runtime value when the app needs its type registration, including when using `GObject.typeFromName`. A side-effect-only namespace import initializes the namespace but does not retain every class. Development and tests do not bundle.

An object that first reaches JavaScript through a callback GIR types only as a `GObject.Closure` loses its class in a production build unless the app references that class as a value. A type annotation is erased, so the object arrives as its nearest retained ancestor, often a plain `GObject.Object`. For example, the `invocation` that `Gio.DBusConnection.registerObjectWithClosures2` passes to a method-call handler lacks `returnValue`, and the first D-Bus call fails, although the same code works in `gtkx dev` and tests. The handlers given to `Gio.busOwnName` and other closure-typed functions behave the same way. Check the class in the handler to keep it in the bundle:

```ts
if (!(invocation instanceof Gio.DBusMethodInvocation)) {
    throw new TypeError("Expected a D-Bus method invocation");
}
```

`Gtk.ClosureExpression` callbacks follow the same rule. An `AdwComboRow` whose `expression` names the items of an `AdwEnumListModel` receives `Adw.EnumListItem` objects; without a value reference to that class, the bundle passes plain objects and `item.getValue()` throws when the row first renders:

```ts
const easingName = Gtk.ClosureExpression.new(
    GObject.TYPE_STRING,
    (item: unknown) => {
        if (!(item instanceof Adw.EnumListItem)) {
            throw new TypeError("Expected an enum list item");
        }
        return item.getName();
    },
    null,
);
```

When a production build receives such an object through a closure and has dropped its class, it prints a warning once for that class, naming the class to reference and the module to import it from:

```text
[gtkx:runtime] warn AdwEnumListItem objects reach JavaScript as GObject
because the production build dropped Adw.EnumListItem, ...
```

The object is still wrapped as its nearest retained ancestor, so the warning usually comes right before the error it explains. Objects returned from typed functions, methods and properties keep at least their declared class and never trigger it, nor do private library classes that have no generated class. Development and tests load every class and never print it.

A type assertion is erased too, so it does not keep a more derived class than the declared one. `Gst.parseLaunch` declares a `Gst.Element`, so `(pipeline as Gst.Bin).getByName("sink")` throws `getByName is not a function` in a production build unless the app references `Gst.Bin` as a value. No warning precedes these errors. Narrow with `instanceof` instead of a cast:

```ts
const pipeline = Gst.parseLaunch(
    "videotestsrc ! videoconvert ! appsink name=sink",
);
if (!(pipeline instanceof Gst.Bin)) throw new TypeError("Expected a bin");
const sink = pipeline.getByName("sink");
```

## Monorepos

Running several apps and shared packages in one pnpm, npm or Yarn workspace, and how they share bindings, is described in [Workspaces](/guide/workspaces#monorepos).

## Component libraries

Building, testing and publishing a package of components that apps install is described in [Workspaces](/guide/workspaces#component-libraries).

## The JSX prop model

How element props, signals, notifications, child slots and refs map to the native API is described in [JSX Elements](/guide/jsx-elements#the-jsx-prop-model).

### Member names

How native method names that overlap GTKX helpers are kept is described in [JSX Elements](/guide/jsx-elements#member-names).

## Passing a GType

Pass a registered GI class wherever a method takes a GType. See [Native Values](/guide/native-values#passing-a-gtype) for registration and returned type IDs.

## Passing a GValue

For most `GValue` inputs, pass a JavaScript value directly. See [Native Values](/guide/native-values#passing-a-gvalue) for typed nulls, output values, and explicit wrappers, and [generated return values](/guide/native-values#generated-return-values) for byte arrays, unpacked values, and async result shapes.

## Generating element reference docs

`gtkx docs` writes reference pages for the project's generated elements to `docs/reference`:

```bash
gtkx docs
```

[`--out`](/guide/cli#gtkx-docs) chooses another directory and [`--base-path`](/guide/cli#gtkx-docs) the URL root of the links between pages. The pages describe the project's configured libraries and element props, including props imported through `elements.config`. Rerun the command after changing those inputs. The [MCP](/guide/mcp) reference tools read the current configuration and need no rerun.

## What agents are given

In an application, codegen also writes `.gtkx/reference` for coding agents and maintains a marked GTKX section in `AGENTS.md`. Text outside that section is preserved, and so is a section that a Markdown formatter has only rewrapped or realigned. It creates a `CLAUDE.md` import only when that file does not already exist.

Commit the rules file and ignore `.gtkx/`, as scaffolded projects do. Set `agents.rules` or `agents.reference` to `false` to disable the corresponding output. Disabling the rules removes the GTKX section from `AGENTS.md`, and deletes that file and the `CLAUDE.md` import when nothing else remains in them. Disabling the reference also removes `.gtkx/reference` and its mention from the rules.

The reference covers the project's bindings. To give an agent the GTKX guide as well, see [Point the agent to the guide](/guide/mcp#point-the-agent-to-the-guide).

## Advanced: Customizing elements

Use element behaviors when a native API needs custom prop handling or child placement. Export a `defineElements` map from a module, keyed by GLib type name, and register it through `elements.behaviors`:

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    elements: { behaviors: "./src/elements.ts" },
});
```

Wrap each behavior with `defineBehavior` from `@gtkx/react/config`, supplying its GI class as the type argument. A behavior on a type also covers its subclasses, and it runs before the built-in behaviors. A behavior's `update` returns the names of the props it handles; any other prop must be a native property of the element. The [ElementBehavior reference](/reference/@gtkx/react/config/type-aliases/ElementBehavior) describes the hooks.

To add a prop, declare it on the props interface of the namespace module that owns the type. This module adds `cursorName` to every widget:

```ts [src/elements.ts]
import type * as Gtk from "@gtkx/gi/gtk";
import { defineBehavior, defineElements } from "@gtkx/react/config";

declare module "@gtkx/jsx/gtk" {
    interface GtkWidgetProps {
        cursorName?: string;
    }
}

const cursor = defineBehavior<Gtk.Widget>({
    update: (widget, prev, next) => {
        const name = next.cursorName;
        if (name !== prev.cursorName) {
            widget.setCursorFromName(typeof name === "string" ? name : null);
        }
        return ["cursorName"];
    },
});

export default defineElements({
    GtkWidget: { behaviors: [cursor] },
});
```

Any element of a `GtkWidget` subclass then accepts it, as in `<GtkButton label="Open" cursorName="pointer" />`. The `declare module` block must sit in a file with a top-level `import` or `export`; without one, it replaces `@gtkx/jsx/gtk` instead of extending it. Keep application effects and higher-level behavior in React components.
