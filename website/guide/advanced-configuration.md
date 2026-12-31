---
title: "Advanced Configuration"
description: "Bind libraries you build, load plugins from outside the project, and add Vite plugins such as MDX."
---

# Advanced Configuration

These recipes extend [Configuration and Codegen](/guide/configuration-and-codegen) for apps that bind a library of their own, import MDX pages, load plugins that users install, or keep the GTK theme.

## Libraries that you build yourself

To bind a library that you build alongside the app, list it in `libraries` and set [`girPath`](/reference/@gtkx/config/index/type-aliases/Config#girpath) to the directory that holds its GIR file. `gtkx dev` restarts the app when that file changes.

When the app runs, the dynamic linker loads the library by the name that its GIR file records. Install the library, or set `LD_LIBRARY_PATH` to its build directory for `gtkx dev`, Vitest and the built app, as `meson devenv` does. [Libraries of your own](/guide/advanced-packaging#libraries-of-your-own) shows how a package ships it.

## Render MDX pages

GTKX imports MDX files once the config file lists their Vite plugin. Install the plugin, the packages that remove the line breaks between blocks, and the types:

```bash
npm install --save-dev @mdx-js/rollup rehype-minify-whitespace \
    unist-util-visit @types/hast @types/mdx
```

Reference the types in `src/gtkx-env.d.ts`, so that TypeScript finds the `.mdx` modules:

```ts [src/gtkx-env.d.ts]
/// <reference types="mdx" />
```

MDX puts a line break between the blocks of a page, which a browser ignores and a `GtkBox` rejects as text. `rehype-minify-whitespace` removes those between HTML elements, and `rehypeComponentBreaks` removes those beside your own components:

```ts [gtkx.config.ts]
import { defineConfig } from "@gtkx/config";
import mdx from "@mdx-js/rollup";
import type { Root } from "hast";
import rehypeMinifyWhitespace from "rehype-minify-whitespace";
import { visit } from "unist-util-visit";

const rehypeComponentBreaks = () => (tree: Root) => {
    visit(tree, "text", ({ value }, index, parent) => {
        if (index === undefined || parent === undefined) return;
        if (value.trim() !== "") return;
        if (!parent.children.some(({ type }) => type.includes("Flow"))) return;
        parent.children.splice(index, 1);
        return index;
    });
};

export default defineConfig({
    applicationId: "com.example.Tasks",
    vite: {
        plugins: [
            mdx({
                rehypePlugins: [rehypeComponentBreaks, rehypeMinifyWhitespace],
            }),
        ],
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

const Paragraph = ({ children }: BlockProps) => (
    <GtkLabel wrap>{children}</GtkLabel>
);

export const HelpPage = () => (
    <Help components={{ wrapper: Page, h1: Heading, p: Paragraph }} />
);
```

## Load plugins from outside the project

An app can load modules that are not part of its project, such as plugins in the user's configuration directory. A plugin cannot import `react` or `@gtkx/jsx` by name, because Node.js looks for packages beside the plugin, and a built app bundles its own copies. Have it export a function that receives them instead:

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

type Plugin = { default: (app: typeof modules) => ComponentType };

export const loadPlugin = async (path: string): Promise<ComponentType> => {
    const { href } = pathToFileURL(path);
    const plugin: Plugin = await import(/* @vite-ignore */ href);

    return plugin.default(modules);
};
```

```tsx [src/index.tsx]
import * as GLib from "@gtkx/gi/glib";
import { join } from "node:path";
import { loadPlugin } from "./plugins.js";

const plugins = join(GLib.getUserConfigDir(), "tasks/plugins");
const Clicks = await loadPlugin(join(plugins, "clicks.js"));
```

Passing a whole module, such as `gtk`, keeps every element of it in the production build, so plugins can use elements that the app does not. `gtkx dev` restarts the app when you save a plugin that it loaded.

## Start without libadwaita's stylesheet

As it initializes, libadwaita replaces the GTK theme with its own stylesheet, unless the `GTK_THEME` environment variable is set. To keep the GTK theme, move the [entry point's](/guide/application-lifecycle#the-application-element) `createRoot().render()` call to `src/main.tsx`, and set the variable to an empty string before you load that module:

```ts [src/index.tsx]
process.env.GTK_THEME = "";
await import("./main.js");
delete process.env.GTK_THEME;
```

The entry module must have no static import that reaches GTKX, since static imports load before the variable is set. Deleting the variable keeps it out of the processes that the app starts.

`Adw.StyleManager` still sets the color scheme of such an app, but the app's styles cannot use Adwaita's variables, such as `--card-bg-color`.
