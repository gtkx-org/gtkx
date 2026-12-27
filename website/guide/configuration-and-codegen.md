---
title: "Configuration and Codegen"
description: "Configure a GTKX project and generate its bindings."
---

# Configuration and Codegen

`gtkx.config.ts` identifies your application and selects the libraries GTKX generates bindings for. Adwaita and GTK are always among them. For resource imports, see [Assets](/guide/assets); for native type wrappers, see [Calling Native APIs](/guide/calling-native-apis).

## The config file

Create `gtkx.config.ts` in the project root:

```ts
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.Tasks",
});
```

List additional libraries by GIR name and version, for example `libraries: ["WebKit-6.0"]`. Install the corresponding GIR files before generating bindings. Use [`girPath`](/reference/@gtkx/config/index/type-aliases/Config#girpath) when they are outside the standard search directories, as those of [a library that you build yourself](/guide/advanced-configuration#libraries-that-you-build-yourself) do. If a class is missing from Gio or GLib, such as `DesktopAppInfo`, see [Troubleshooting](/guide/troubleshooting#a-class-is-missing-from-gio-or-glib).

`gtkx dev` regenerates the bindings and restarts the app when the configuration changes.

### Finding a library's GIR name

The development package of a library contains its GIR file, and the file's name without `.gir` is the library's name and version. For WebKitGTK, list the files of its package:

::: code-group

```bash [Fedora]
rpm -ql webkitgtk6.0-devel | grep '\.gir$'
```

```bash [Debian and Ubuntu]
dpkg -L libwebkitgtk-6.0-dev | grep '\.gir$'
```

```bash [Arch Linux]
pacman -Ql webkitgtk-6.0 | grep '\.gir$'
```

:::

The output includes `/usr/share/gir-1.0/WebKit-6.0.gir`, so the entry is `WebKit-6.0`. Its modules are `@gtkx/gi/webkit` and `@gtkx/jsx/webkit`, named after the library in lower case without its version.

<span id="every-option"></span>Use the [configuration reference](/reference/@gtkx/config/index/type-aliases/Config) for available settings. Application icons and package metadata are covered in [Deploying](/guide/deploying), and agent tool settings in [MCP](/guide/mcp).

## GTK and libadwaita

A project runs either on Glitter or on the GTK and libadwaita of the system.

### GTK from Glitter

[Glitter](https://github.com/gtkx-org/glitter) is GTKX's own build of GTK 4.22 and libadwaita 1.9, with fixes that their releases do not have yet. A new project uses it instead of the system's copies. In another project, install the `@gtkx/glitter` package, about 23 MB, and turn on [`glitter`](/reference/@gtkx/config/index/type-aliases/Config#glitter):

```bash
npm install -D @gtkx/glitter
```

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    glitter: true,
});
```

The version of the package is the release of Glitter that the project uses, so update the package to get a later one. [Deploying](/guide/deploying#runtime-and-library-requirements) covers what your app's packages include.

GTKX 3.0 will turn Glitter on by default. With `glitter: false`, the project stays on the system's GTK and libadwaita, and the app meets the defects that Glitter corrects.

Glitter needs [some libraries of the system](/guide/getting-started#system-packages), and a library in `libraries` that it does not have still comes from there.

### GTK from the system

Without the flag, codegen reads the system's GIR files, and the app loads the system's GTK and libadwaita. They must be GTK 4.20 or later and libadwaita 1.8 or later. Install their development packages:

::: code-group

```bash [Fedora 44]
sudo dnf install gtk4-devel libadwaita-devel glib2-devel \
    gobject-introspection-devel pkgconf-pkg-config
```

```bash [Ubuntu 26.04]
sudo apt install libgtk-4-dev libadwaita-1-dev libglib2.0-dev \
    libgirepository1.0-dev pkgconf
```

```bash [Arch Linux]
sudo pacman -S --needed gtk4 libadwaita glib2 gobject-introspection pkgconf
```

:::

Check the installed versions:

```bash
pkg-config --modversion gtk4 libadwaita-1 glib-2.0
```

Other distributions need equivalent development packages; [GTK's Linux installation guide](https://www.gtk.org/docs/installations/linux) lists their names.

::: tip Older distributions
Debian 13 and Ubuntu 24.04 ship GTK and libadwaita releases older than the minimums. Use [Glitter](#gtk-from-glitter), or run the Fedora command inside a [Toolbx](https://containertoolbx.org/) or [Distrobox](https://distrobox.it/) container, which shares your desktop session with the app.
:::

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

To share configuration between projects, merge each project's own settings into a common base with [`mergeConfig`](/reference/@gtkx/config/index/functions/mergeConfig).

<span id="selecting-another-configuration"></span>To pick another configuration file for one command or for tests, pass [`--config`](/guide/cli#selecting-another-configuration).

## Environment files

`gtkx dev`, `gtkx build` and Vitest read [Vite's environment files](https://vite.dev/guide/env-and-mode#env-files) from the project directory: `.env`, `.env.local`, `.env.[mode]` and `.env.[mode].local`, where the mode is `development` for `gtkx dev`, `production` for `gtkx build` and `test` for Vitest.

```ini [.env]
VITE_REPORT_URL=https://reports.example.com/submit
```

```ts
const endpoint = import.meta.env.VITE_REPORT_URL;
```

The scaffold's `src/gtkx-env.d.ts` types `import.meta.env`. Declare your own variables there:

```ts [src/gtkx-env.d.ts]
interface ImportMetaEnv {
    readonly VITE_REPORT_URL: string;
}
```

`gtkx build` writes the value of each `VITE_` variable that the app reads into the JavaScript it emits in `dist/` as text, so it ships in every package `gtkx deploy` makes and cannot be changed on an installed app. Never put a secret in a `VITE_` variable: anyone with the package can read it. Read settings that differ per machine or per run from `process.env` when the app runs.

## Vite plugins

An app that imports a file type that GTKX does not load, such as MDX, needs a Vite plugin for it. List the plugin in `vite.plugins`, and `gtkx dev`, `gtkx build` and the Vitest plugin apply it to the app's modules. [`ViteOptions`](/reference/@gtkx/config/index/type-aliases/ViteOptions) describes their order and limits, and [Render MDX pages](/guide/advanced-configuration#render-mdx-pages) shows a complete setup.

## Module aliases

To import a module by a path that does not depend on the importing file, declare an alias in the [`imports`](https://nodejs.org/api/packages.html#subpath-imports) of `package.json`:

```json [package.json]
{
    "imports": {
        "#/*": "./src/*"
    }
}
```

```tsx [src/pages/home.tsx]
import { TaskRow } from "#/components/task-row.js";
```

`tsc`, `gtkx dev`, `gtkx build` and Vitest all resolve it. Do not declare aliases of your own in the `paths` of `tsconfig.json`: `tsc` and `gtkx build` follow them, but `gtkx dev` and Vitest cannot find the module.

<span id="plugins-from-outside-the-project"></span>To import modules that are not part of the project, such as plugins that a user installs, see [Load plugins from outside the project](/guide/advanced-configuration#load-plugins-from-outside-the-project).

## Generated bindings

<span id="what-codegen-emits"></span>Run generation after installing dependencies, or after changing the configured libraries or a [`future` flag that changes the bindings](/guide/upgrading-to-3#turn-on-the-future-flags), and before `tsc`, which reads what it generates:

```bash
npx gtkx codegen
```

GTKX generates modules under `node_modules/.gtkx` and links them as `@gtkx/gi` and `@gtkx/jsx`. They belong to the project and are not separate npm dependencies. `gtkx dev`, `gtkx build` and the Vitest plugin also generate them when they are missing or out of date.

Import classes, enums, and functions from GI modules, and elements from JSX modules:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { AdwHeaderBar } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";
```

Both packages use namespace subpaths; neither has a bare root import. Use [`@gtkx/cairo`](/guide/cairo) for Cairo.

<span id="library-initialization"></span>Importing a namespace initializes its library, so do not call `Gtk.init()` or `Gst.init()`.

<span id="production-bindings"></span>A production build keeps only the generated classes the app references; [Troubleshooting](/guide/troubleshooting#an-object-lacks-its-class-in-a-production-build) covers the errors this causes.

<span id="monorepos"></span><span id="component-libraries"></span><span id="the-jsx-prop-model"></span><span id="member-names"></span><span id="passing-a-gtype"></span><span id="passing-a-gvalue"></span><span id="generating-element-reference-docs"></span><span id="what-agents-are-given"></span><span id="advanced-customizing-elements"></span>[Workspaces](/guide/workspaces) covers monorepos and component libraries. [JSX Elements](/guide/jsx-elements) covers the prop model and the [element reference](/guide/jsx-elements#element-reference), [Advanced Elements](/guide/advanced-elements#custom-props) covers custom props, [Calling Native APIs](/guide/calling-native-apis) covers GTypes and GValues, and [App Inspection (MCP)](/guide/mcp#what-agents-are-given) covers the files codegen writes for coding agents.

## Future flags

The `future` block opts into behavior that will become the default in the next major version, so you can move to it one change at a time. [Turn on the future flags](/guide/upgrading-to-3#turn-on-the-future-flags) lists the flags with what to change for each.
