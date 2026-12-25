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

GLib keeps `DesktopAppInfo` and other Unix-only parts of Gio in a library of their own, which GTK does not bring in. Add `"GioUnix-2.0"` to `libraries` and import them from `@gtkx/gi/giounix`. Names that began with `Unix` in Gio lose it, so the `Gio.UnixInputStream` of older GJS code is `GioUnix.InputStream`. GLib's Unix functions are in `"GLibUnix-2.0"` in the same way: `GLib.unix_open_pipe` is `GLibUnix.openPipe`.

Configuration modules and their local imports use ESM. Use `.ts`, `.mts`, `.js`, or `.mjs` files with `import` and `export`; TypeScript configuration runs through Node's native type stripping and must use erasable syntax. JSON, JSONC, JSON5, YAML, and TOML configuration files are also supported.

`gtkx dev` watches the config and the local dependencies it loads, including shared config layers and imported data, and the GIR files the bindings were generated from, such as a library built alongside the app into a `girPath` directory. Changes regenerate bindings and restart the app.

Install the corresponding GIR files before generating bindings. Use `girPath` when they live outside the standard search directories. Supplying a newer GIR file changes the declarations, not the library that runs your app.

At run time the dynamic linker loads each library by the `shared-library` name its GIR file records, or by the name its typelib records when the GIR has none, so a library built alongside the app has to be installed or on the linker's search path. When that name is the path of a file in a system library directory, such as `/usr/lib/libastal-bluetooth.so.0.1.0`, codegen records the file's soname instead, so the app also finds the library where another distribution or a Flatpak installs it. The linker loads any other path as written. Point `LD_LIBRARY_PATH` at its build directory for `gtkx dev`, `gtkx build` output and Vitest, as `meson devenv` does; a library the linker cannot find fails with the linker's reason, such as `cannot open shared object file`. [Libraries of your own](/guide/deploying#libraries-of-your-own) shows how a package ships it.

<span id="every-option"></span>Use the [configuration reference](/reference/@gtkx/config/index/type-aliases/Config) for available settings. Application icons and package metadata are covered in [Deploying](/guide/deploying), and agent tool settings in [MCP](/guide/mcp).

## Modes and shared configuration

`$development` and `$production` blocks override settings in one mode. `gtkx dev` runs in development mode; `gtkx build` and `gtkx deploy` run in production mode:

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    $development: { applicationId: "com.example.Tasks.Devel" },
});
```

The app reads the resolved application ID from `virtual:gtkx-config`, a module GTKX generates from the config file. Under `gtkx dev` it holds the `$development` value, and in the Storybook explorer [the explorer's own ID](/guide/storybook#data-shared-with-the-app). The scaffold's `src/gtkx-env.d.ts` types the module:

```ts
import { applicationId } from "virtual:gtkx-config";
```

A project has one set of generated bindings, which `tsc` and your editor read too. A block must therefore leave alone the settings that change them: `libraries`, `girPath`, `glitter.version`, `elements` and [the `future` flags that change the bindings](/guide/upgrading-to-3#turn-on-the-future-flags). Otherwise the command that runs in that mode stops with an error that names the setting and the block. The same holds for a config that depends on the mode in another way.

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

## Vite plugins

An app that imports a file type that GTKX does not load, such as MDX, needs a Vite plugin for it. List the plugin in `vite.plugins`, and `gtkx dev`, `gtkx build` and the Vitest plugin apply it to the app's modules. [`ViteOptions`](/reference/@gtkx/config/index/type-aliases/ViteOptions) describes the order in which plugins run. GTKX takes no other Vite option and does not support a `vite.config.ts`; `future.v3IgnoredViteConfig` makes it ignore the file.

For MDX pages, install the plugin, its types and a rehype plugin:

```bash
npm install --save-dev @mdx-js/rollup @types/mdx rehype-minify-whitespace
```

Reference the types in `src/gtkx-env.d.ts`, so that TypeScript finds the `.mdx` modules:

```ts [src/gtkx-env.d.ts]
/// <reference types="mdx" />
```

MDX puts a line break between the blocks of a page, which a browser ignores and a `GtkBox` rejects as text. `rehype-minify-whitespace` removes these line breaks:

```ts [gtkx.config.ts]
import { defineConfig } from "@gtkx/config";
import mdx from "@mdx-js/rollup";
import rehypeMinifyWhitespace from "rehype-minify-whitespace";

export default defineConfig({
    applicationId: "com.example.Tasks",
    vite: {
        plugins: [mdx({ rehypePlugins: [rehypeMinifyWhitespace] })],
    },
});
```

A page renders HTML elements such as `h1` and `p`, so give it a component for each one it uses:

```tsx [src/help-page.tsx]
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import type { ReactNode } from "react";
import Help from "./help.mdx";

type BlockProps = { children?: ReactNode };

const Page = ({ children }: BlockProps) => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={12}>
        {children}
    </GtkBox>
);

const Heading = ({ children }: BlockProps) => (
    <GtkLabel cssClasses={["title-1"]}>{children}</GtkLabel>
);

const Paragraph = ({ children }: BlockProps) => <GtkLabel wrap>{children}</GtkLabel>;

export const HelpPage = () => (
    <Help components={{ wrapper: Page, h1: Heading, p: Paragraph }} />
);
```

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

`tsc`, `gtkx dev`, `gtkx build` and Vitest all resolve it. Do not declare aliases of your own in the `paths` of `tsconfig.json`: `tsc` and `gtkx build` follow them, but `gtkx dev` and Vitest cannot find the module. In a [component library](/guide/workspaces#component-libraries), use relative imports, since the built files keep an alias that points at `src`.

## Plugins from outside the project

An app can load modules that are not part of its project, such as plugins in the user's configuration directory. A plugin cannot import `react` or `@gtkx/jsx` by name, because Node.js looks for packages beside the plugin, and a built app carries its copies inside its bundle. Have it export a function that receives them instead:

```js [~/.config/tasks/plugins/clicks.js]
export default ({ React, gtk }) =>
    function Clicks() {
        const [count, setCount] = React.useState(0);

        return React.createElement(gtk.GtkButton, {
            label: `Clicked ${count} times`,
            onClicked: () => setCount(count + 1),
        });
    };
```

The app imports the plugin by its `file:` URL and calls that function. `@vite-ignore` silences Vite's warning that it cannot analyze the import:

```ts [src/plugins.ts]
import * as gtk from "@gtkx/jsx/gtk";
import type { ComponentType } from "react";
import * as React from "react";
import { pathToFileURL } from "node:url";

const modules = { React, gtk };

type Plugin = (app: typeof modules) => ComponentType;

export const loadPlugin = async (path: string): Promise<ComponentType> => {
    const plugin: { default: Plugin } = await import(/* @vite-ignore */ pathToFileURL(path).href);

    return plugin.default(modules);
};
```

```tsx [src/index.tsx]
import * as GLib from "@gtkx/gi/glib";
import { join } from "node:path";
import { loadPlugin } from "./plugins.js";

const Clicks = await loadPlugin(join(GLib.getUserConfigDir(), "tasks/plugins/clicks.js"));
```

Passing a whole module, such as `gtk`, keeps every element of it in the production build, so plugins can use elements that the app does not. `gtkx dev` restarts the app when you save a plugin that it loaded.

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

[Glitter](https://github.com/gtkx-org/glitter) is GTKX's own build of GTK 4.22 and libadwaita 1.9, with fixes that their releases do not have yet. The [`v3UseGlitter`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3useglitter) flag, which a new project turns on, makes a project use it instead of the system's copies:

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    future: { v3UseGlitter: true },
});
```

Codegen then generates the bindings from Glitter's GIR files, which offer the API of GLib 2.84 even where the system has a later one. `gtkx dev`, `gtkx storybook` and Vitest load Glitter's libraries into the app. `gtkx build` copies them into `dist/glitter`, and the built app loads them from there, so keep that directory beside the bundle. [Deploying](/guide/deploying#runtime-and-library-requirements) covers what packages carry.

In a project that turns the flag on later, remove GTK and libadwaita from `deploy.depends` and `deploy.minimumLibraryVersions`, since packages carry both. In tests, look for a menu item that shows a boolean state by the role `MENU_ITEM_CHECKBOX` instead of `MENU_ITEM`.

Glitter needs [some libraries of the system](/guide/getting-started#system-packages), and every other library in `libraries` still comes from there. So does GStreamer: `GtkVideo` and `GtkMediaFile` play files only where the system has GStreamer 1.24 or later.

GTKX downloads Glitter from GitHub, about 13 MB, when a command first needs it, and keeps it in `~/.cache/gtkx/glitter`, where every project finds it. In CI, [cache `~/.cache/gtkx`](/guide/testing#continuous-integration). On a machine without network access, the command stops with an error that names the archive to download elsewhere and the path to place it at.

Each version of GTKX pins one release of Glitter. To use a security release that came out later, name it in [`glitter.version`](/reference/@gtkx/config/index/type-aliases/GlitterOptions#version).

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

Other distributions need equivalent development packages; [GTK's Linux installation guide](https://www.gtk.org/docs/installations/linux) lists their names. A runtime-only package is insufficient for code generation.

::: tip Older distributions
Debian 13 and Ubuntu 24.04 ship GTK and libadwaita releases older than the minimums. Turn on `v3UseGlitter`, or run the Fedora command inside a [Toolbx](https://containertoolbx.org/) or [Distrobox](https://distrobox.it/) container, which shares your desktop session with the app.
:::

## Generated bindings

<span id="what-codegen-emits"></span>Run generation after installing dependencies, or after changing the configured libraries or a [`future` flag that changes the bindings](/guide/upgrading-to-3#turn-on-the-future-flags), and before `tsc`, which reads what it generates:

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
