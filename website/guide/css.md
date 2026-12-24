---
title: "CSS"
description: "Apply widget styles and reusable classes in GTKX."
---

# CSS

GTKX provides a `style` prop for individual widgets and `@gtkx/css` for reusable styles. Use [Adwaita's style classes](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/style-classes.html) for standard widget styling. For custom rules, use [GTK's supported CSS properties](https://docs.gtk.org/gtk4/css-properties.html); keep layout in widget props.

## Style one widget

The `style` prop accepts an object with camelCase property names:

```tsx
import { GtkLabel } from "@gtkx/jsx/gtk";

<GtkLabel
    label="Overdue"
    style={{ color: "var(--error-color)", fontWeight: 700 }}
/>;
```

Keys starting with `--` set CSS custom properties, which the widget and its descendants read through `var()`. Overriding Adwaita's variables recolors a subtree:

<<< @/figures/guide/css-accent.tsx [src/accent-override.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-css-accent-light.png" width="360" height="260" loading="lazy" alt="A window titled CSS with a blue Publish button and a green Save button side by side." />
    <img class="result-dark" src="/figures/guide-css-accent-dark.png" width="360" height="260" loading="lazy" alt="A window titled CSS with a blue Publish button and a green Save button side by side." />
    <figcaption>Captured from the sample above. Only <strong>Save</strong>, inside the box that overrides the accent variables, turns green.</figcaption>
</figure>

Use `style` for values specific to one widget, such as a color computed from props. GTKX batches these updates and reloads only the provider holding each changed rule, but frequent changes still make GTK recalculate styles. Prefer native animated properties or CSS transitions when they express the effect. See [Animations](/guide/animations) for animated styles.

## Create reusable classes

`css` accepts a tagged template or style object and returns a class name for `cssClasses`:

<<< @/figures/guide/css-overdue.tsx [src/due-label.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-css-overdue-light.png" width="360" height="200" loading="lazy" alt="A window titled CSS with the word Overdue in bold red at its center." />
    <img class="result-dark" src="/figures/guide-css-overdue-dark.png" width="360" height="200" loading="lazy" alt="A window titled CSS with the word Overdue in bold red at its center." />
    <figcaption>Captured from the sample above. The label takes the theme's error color in each color scheme.</figcaption>
</figure>

Use these classes for styles shared by several widgets, or for rules such as `@media` and `@keyframes` that the `style` prop does not expose.

## Combine classes

[`cx`](/reference/@gtkx/css/variables/cx) returns the array that `cssClasses` expects:

```tsx
import { css, cx } from "@gtkx/css";
import { GtkButton } from "@gtkx/jsx/gtk";

const action = css({ minWidth: 96 });

<GtkButton
    label="Save"
    cssClasses={cx(action, canSave && "suggested-action")}
/>;
```

## Apply global rules

`injectGlobal` inserts selectors without a generated class:

```ts
import { injectGlobal } from "@gtkx/css";

injectGlobal`
    window {
        background: var(--window-bg-color);
    }
`;
```

Global rules suit styles that stay the same while the app runs. To switch a value at run time, such as a theme color, set it as a custom property in the window's `style` prop instead.

### Import a stylesheet

A plain `.css` import also works: the GTKX CLI turns it into an `injectGlobal` call. Global rules remain installed for the application's lifetime. The rules can nest, but `gtkx dev`, `gtkx build` and Vitest reject preprocessor files such as `.scss` and `.pcss`, and CSS modules (`.module.css`).

Relative references in the file are bundled with the app. A relative `url()`, such as `background-image: url("../data/paper.png")`, becomes a [`?resource`](/guide/assets#resources) file, and a relative `@import` loads that stylesheet before the file's own rules.

Other `url()` values reach GTK unchanged. A `resource://` or `file://` URI loads, but an absolute path such as `url("/com/example/Tasks/paper.png")` draws nothing, because the installed stylesheet has no location to resolve it against; `gtkx dev` and `gtkx build` warn about it. In `css` and `style`, interpolate a `?resource` import instead:

```ts
import { css } from "@gtkx/css";
import paperPath from "../data/paper.png?resource";

const paper = css`
    background-image: url("resource://${paperPath}");
`;
```

### Load Adwaita's `style.css`

A stylesheet imported with [`?resource`](/guide/assets#resources) is bundled unchanged rather than installed. Use this for the `style.css` that [Adwaita loads](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.Application.html#automatic-resources) from the application's resource base path, as in a ported GNOME application:

```ts
import "../data/style.css?resource=/com/example/Tasks/style.css";
import "../data/paper.png?resource=/com/example/Tasks/paper.png";
```

GTK resolves `url()` values in that file against its resource path, so `url("paper.png")` and `url("/com/example/Tasks/paper.png")` both load the image imported beside it. Import each image the stylesheet references at its matching path, since GTKX bundles only imported files. `gtkx build` warns about a `url()` or `@import` under the application's resource base path that names no bundled file.

## Restyle a component library

The styles that a [component library](/guide/workspaces#component-libraries) adds with `css`, `injectGlobal` or an imported stylesheet rank below the application's, as Adwaita's do. An application rule overrides a library rule whatever their order and specificity, so the application can restyle the library's widgets, for example through a class it passes to a library component. In the library's own tests and stories, its styles are the project's own and rank as an application's.

## Follow appearance preferences

Media queries in `css`, `injectGlobal` and imported `.css` files follow the display's [`Gtk.Settings`](https://docs.gtk.org/gtk4/class.Settings.html): its color scheme, its contrast preference and, on GTK 4.22 or later, its reduced-motion preference. `@gtkx/react` initializes libadwaita in every app, even one that renders no Adwaita widget, and libadwaita's [Adw.StyleManager](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.StyleManager.html) sets the color scheme from the system's preference and the application's override.

Use theme variables in custom styles so their colors follow the active appearance. When a rule needs to change by preference, place its `@media` block inside `css`:

```ts
import { css } from "@gtkx/css";

const card = css`
    background: var(--card-bg-color);
    box-shadow: 0 1px 3px var(--shade-color);

    @media (prefers-color-scheme: dark) {
        box-shadow: none;
    }
`;
```

Give font sizes in `pt`, `em` or `rem`, which grow with the desktop's Large Text setting. A size in `px` does not, and a number in `style` or `css` is a length in `px`, so a label with `fontSize: 20` keeps its size while the text around it grows:

```tsx
import { GtkLabel } from "@gtkx/jsx/gtk";

<GtkLabel label="Overdue" style={{ fontSize: "1.25em" }} />;
```

See [Add Preferences](/tutorial/preferences-and-theming#read-and-bind-settings) for an application preference that switches the scheme through the `styleManager` prop of `AdwApplication`. An app that renders `GtkApplication` sets the scheme on `Adw.StyleManager` itself:

```tsx
import * as Adw from "@gtkx/gi/adw";
import { useEffect } from "react";

export const useDarkStyle = (dark: boolean): void => {
    useEffect(() => {
        Adw.StyleManager.getDefault().colorScheme = dark
            ? Adw.ColorScheme.FORCE_DARK
            : Adw.ColorScheme.FORCE_LIGHT;
    }, [dark]);
};
```

To see the app in the dark style or in high contrast without changing the desktop's settings, start `gtkx dev` or the tests with the `ADW_DEBUG_COLOR_SCHEME=prefer-dark` and `ADW_DEBUG_HIGH_CONTRAST=1` environment variables.

To see an app with larger text, set the text resolution on the display's settings from the app or a test. It is 96 dots per inch at the normal size, in units of 1/1024, and a value the app sets outranks the desktop's:

```ts
import * as Gtk from "@gtkx/gi/gtk";

const settings = Gtk.Settings.getDefault();
if (settings) settings.gtkXftDpi = 1.25 * 96 * 1024;
```

### Start without libadwaita's stylesheet

As it initializes, libadwaita replaces the GTK theme with its own stylesheet, unless the `GTK_THEME` environment variable is set. To keep the GTK theme, set the variable to an empty string in the entry module before you load the app:

```ts [src/index.tsx]
process.env.GTK_THEME = "";
await import("./main.js");
delete process.env.GTK_THEME;
```

Move the [entry point's](/guide/application-lifecycle#the-application-element) `createRoot().render()` call to `src/main.tsx`. The entry module must have no static import that reaches GTKX, since static imports load before the variable is set. Deleting the variable keeps it out of the processes that the app starts.

`Adw.StyleManager` still sets the color scheme of such an app, but the app's styles cannot use Adwaita's variables, such as `--card-bg-color`.

## Use a bundled font

A `?font` import bundles the font and returns its family name. Pass that name directly to `fontFamily`:

```tsx
import { GtkLabel } from "@gtkx/jsx/gtk";
import bodyFont from "../data/fonts/Inter-Regular.otf?font";

<GtkLabel label="Bundled" style={{ fontFamily: bodyFont }} />;
```

To add a font for fallback coverage without selecting it, use a side-effect import such as `import "../data/fonts/NotoSansKR.otf?font";`. See [Fonts](/guide/assets#fonts) for font imports.
