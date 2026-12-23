---
title: "Configuration and Codegen"
description: "Configure a GTKX project and generate its bindings."
---

# Configuration and Codegen

`gtkx.config.ts` identifies your application and selects the libraries GTKX generates bindings for. GTKX 2 includes Adwaita and GTK by default. For resource imports, see [Assets](/guide/assets); for native type wrappers, see [Calling Native APIs](/guide/calling-native-apis).

## The config file

Create `gtkx.config.ts` in the project root:

```ts
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.Tasks",
});
```

List additional libraries by GIR name and version, for example `libraries: ["WebKit-6.0"]`. Codegen starts from `Adw-1` and follows its GIR dependencies, including `Gtk-4.0`.

Configuration modules and their local imports use ESM. Use `.ts`, `.mts`, `.js`, or `.mjs` files with `import` and `export`; TypeScript configuration runs through Node's native type stripping and must use erasable syntax. JSON, JSONC, JSON5, YAML, and TOML configuration files are also supported.

`gtkx dev` watches the config and the local dependencies it loads, including shared config layers and imported data, and the GIR files the bindings were generated from, such as a library built alongside the app into a `girPath` directory. Changes regenerate bindings and restart the app.

Install the corresponding GIR files before generating bindings. Use `girPath` when they live outside the standard search directories. Supplying a newer GIR file changes the declarations, not the library that runs your app.

At run time the dynamic linker loads each library by the `shared-library` name its GIR file records, or by the name its typelib records when the GIR has none, so a library built alongside the app has to be installed or on the linker's search path. When that name is the path of a file in a system library directory, such as `/usr/lib/libastal-bluetooth.so.0.1.0`, codegen records the file's soname instead, so the app also finds the library where another distribution or a Flatpak installs it. The linker loads any other path as written. Point `LD_LIBRARY_PATH` at its build directory for `gtkx dev`, `gtkx build` output and Vitest, as `meson devenv` does; a library the linker cannot find fails with the linker's reason, such as `cannot open shared object file`.

<span id="every-option"></span>Use the [configuration reference](/reference/@gtkx/config/index/type-aliases/Config) for available settings. Application icons and package metadata are covered in [Deploying](/guide/deploying), and agent tool settings in [MCP](/guide/mcp).

## Modes and shared configuration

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

For shared configuration, `mergeConfig(base, override)` applies the override over the base.

<span id="selecting-another-configuration"></span>To pick another configuration file for one command or for tests, pass [`--config`](/guide/cli#selecting-another-configuration).

## Environment files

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

Only the project directory is read. A `.env` at the root of a workspace does not apply to the apps in it, and no setting moves the directory; keep each app's files next to its `gtkx.config.ts`.

`gtkx build` writes each value into the JavaScript it emits in `dist/` as text, so it ships in every package `gtkx deploy` makes and cannot be changed on an installed app. Never put secrets in these files: anyone with the package can read them. Read settings that differ per machine or per run from `process.env` when the app runs.

## Future flags

The `future` block opts into behavior that will become the default in the next major version, so you can move to it one change at a time.

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    future: { v3ControlledRestore: true },
});
```

[`FutureOptions`](/reference/@gtkx/config/index/type-aliases/FutureOptions) lists every flag, and [Controlled Props](/guide/controlled-props) describes `v3ControlledRestore`.

### GTK from Glitter

[Glitter](https://github.com/gtkx-org/glitter) is GTKX's own build of GTK and libadwaita, with fixes that their releases do not have yet. The [`v3UseGlitter`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3useglitter) flag makes a project use it instead of the system's copies:

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    future: { v3UseGlitter: true },
});
```

Codegen then generates the bindings from Glitter's GIR files, and `gtkx dev`, `gtkx storybook` and Vitest load its libraries into the app. `gtkx build` copies the libraries into `dist/glitter`, and the built app loads them from there, so keep that directory beside the bundle. Every other library in `libraries` still comes from the system.

GTKX downloads Glitter from GitHub when a command first needs it and keeps it in `~/.cache/gtkx/glitter`, where every project finds it. After that, no command needs the network. Cache that directory in CI. On a machine without network access, the error names the archive to download elsewhere and the path to place it at.

Each version of GTKX pins one release of Glitter. To use a security release that came out later, name it in [`glitter.version`](/reference/@gtkx/config/index/type-aliases/GlitterOptions#version).

## Generated bindings

<span id="what-codegen-emits"></span>Run generation after installing dependencies or changing the configured libraries:

```bash
gtkx codegen
```

GTKX generates modules under `node_modules/.gtkx` and links them as `@gtkx/gi` and `@gtkx/jsx`. They belong to the project and are not separate npm dependencies. `gtkx dev`, `gtkx build` and the Vitest plugin also generate them when they are missing or out of date.

A project without `@gtkx/react` gets only `@gtkx/gi`, and its `@gtkx/jsx` comes back once `@gtkx/react` is installed again. Projects that resolve the same dependency directory share their generated bindings, as described in [Shared bindings](/guide/workspaces#shared-bindings).

Import classes, enums, and functions from GI modules, and elements from JSX modules:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { AdwHeaderBar } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";
```

Both packages use namespace subpaths; neither has a bare root import. Use [`@gtkx/cairo`](/guide/cairo) for Cairo.

<span id="library-initialization"></span>Importing a namespace initializes its library: when its GIR declares a top-level `init` function that takes no arguments, such as `Gtk.init()` or `Gst.init()`, the namespace calls it as it loads, so a later `Gst.init(argv)` call does nothing and GStreamer options go through environment variables such as `GST_DEBUG`. Library teardown functions such as `GtkSource.finalize()` are never called; the process releases the libraries when it exits.

<span id="production-bindings"></span>A production build keeps only the generated classes the app references; [Troubleshooting](/guide/troubleshooting#an-object-lacks-its-class-in-a-production-build) covers the errors this causes.

<span id="monorepos"></span><span id="component-libraries"></span><span id="the-jsx-prop-model"></span><span id="member-names"></span><span id="passing-a-gtype"></span><span id="passing-a-gvalue"></span><span id="generating-element-reference-docs"></span><span id="what-agents-are-given"></span><span id="advanced-customizing-elements"></span>[Workspaces](/guide/workspaces) covers monorepos and component libraries. [JSX Elements](/guide/jsx-elements) covers the prop model, member names, [element reference docs](/guide/jsx-elements#element-reference) and [custom props](/guide/jsx-elements#custom-props), [Calling Native APIs](/guide/calling-native-apis) covers GTypes and GValues, and [App Inspection (MCP)](/guide/mcp#what-agents-are-given) covers the files codegen writes for coding agents.
