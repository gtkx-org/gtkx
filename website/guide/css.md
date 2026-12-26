---
title: "CSS"
description: "Apply widget styles and reusable classes in GTKX."
---

# CSS

GTKX provides a `style` prop for individual widgets and `@gtkx/css` for reusable styles. Use [Adwaita's style classes](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/style-classes.html) for standard widget styling. For custom rules, use [GTK's supported CSS properties](https://docs.gtk.org/gtk4/css-properties.html); keep [layout](/guide/jsx-elements#layout) in widget props.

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

Use `style` for values specific to one widget, such as a color computed from props. See [Animations](/guide/animations#animated-styles) for styles that change every frame.

## Create reusable classes

[`css`](/reference/@gtkx/css/variables/css) accepts a tagged template or style object and returns a class name for `cssClasses`:

<<< @/figures/guide/css-overdue.tsx [src/due-label.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-css-overdue-light.png" width="360" height="200" loading="lazy" alt="A window titled CSS with the word Overdue in bold red at its center." />
    <img class="result-dark" src="/figures/guide-css-overdue-dark.png" width="360" height="200" loading="lazy" alt="A window titled CSS with the word Overdue in bold red at its center." />
    <figcaption>Captured from the sample above. The label takes the theme's error color in each color scheme.</figcaption>
</figure>

Use these classes for styles shared by several widgets, or for rules such as `@media` and `@keyframes` that the `style` prop does not expose.

## Style states and parts

In a nested rule, `&` stands for the widget. Add a pseudo-class to style one of its states, such as `&:hover`, `&:checked` or `&:disabled`. A widget can also consist of several CSS nodes, which a rule selects by name. This one colors the `slider` node of a scale while the pointer is over the scale:

<<< @/figures/guide/css-slider.tsx [src/volume-slider.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-css-slider-light.png" width="360" height="200" loading="lazy" alt="A window titled CSS with a horizontal slider whose round handle is blue." />
    <img class="result-dark" src="/figures/guide-css-slider-dark.png" width="360" height="200" loading="lazy" alt="A window titled CSS with a horizontal slider whose round handle is blue." />
    <figcaption>Captured from the sample above with the pointer over the scale.</figcaption>
</figure>

The `style` prop takes the same nested rules as keys, such as `"&:hover"`. GTK's [CSS overview](https://docs.gtk.org/gtk4/css-overview.html) describes the selectors, and the documentation of each widget class lists its nodes, as that of [`Gtk.Scale`](https://docs.gtk.org/gtk4/class.Scale.html#css-nodes) does.

### Find CSS nodes in the GTK Inspector

To see the nodes, style classes and states of the widgets in your running app, start it with the [GTK Inspector](https://docs.gtk.org/gtk4/running.html#interactive-debugging):

```bash
GTK_DEBUG=interactive npm run dev
```

Click **Select an Object** in the inspector's header bar, then a widget in your app, and open **CSS Nodes** in the inspector's sidebar.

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

[`injectGlobal`](/reference/@gtkx/css/variables/injectGlobal) inserts selectors without a generated class:

```ts
import { injectGlobal } from "@gtkx/css";

injectGlobal`
    window {
        background: var(--window-bg-color);
    }
`;
```

### Import a stylesheet

<span id="restyle-a-component-library"></span>A plain `.css` import also works: the GTKX CLI turns it into an `injectGlobal` call.

<span id="load-adwaita-s-style-css"></span>A relative `url()` in the stylesheet, such as `background-image: url("../data/paper.png")`, becomes a [`?resource`](/guide/assets#resources) file. In `css` and `style`, interpolate a `?resource` import instead:

```ts
import { css } from "@gtkx/css";
import paperPath from "../data/paper.png?resource";

const paper = css`
    background-image: url("resource://${paperPath}");
`;
```

## Follow appearance preferences

Media queries in `css`, `injectGlobal` and imported `.css` files follow the display's [`Gtk.Settings`](https://docs.gtk.org/gtk4/class.Settings.html): its color scheme, its contrast preference and, on GTK 4.22 or later, its reduced-motion preference.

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

Give font sizes in `pt`, `em` or `rem`, which grow with the desktop's Large Text setting. A size in `px`, or a plain number, does not.

See [Add Preferences](/tutorial/preferences-and-theming#a-settings-schema) for an application preference that switches the scheme through the `styleManager` prop of `AdwApplication`.

To see the app in the dark style or in high contrast without changing the desktop's settings, start `gtkx dev` or the tests with the `ADW_DEBUG_COLOR_SCHEME=prefer-dark` and `ADW_DEBUG_HIGH_CONTRAST=1` environment variables.

<span id="start-without-libadwaita-s-stylesheet"></span>[Advanced Configuration](/guide/advanced-configuration#start-without-libadwaita-s-stylesheet) shows how to start an app without libadwaita's stylesheet, and [Advanced Testing](/guide/advanced-testing#larger-text) shows how to test one with larger text.

## Use a bundled font

A `?font` import bundles the font and returns its family name. Pass it to `fontFamily` in quotes, which CSS needs for a name such as Source Sans 3:

```tsx
import { GtkLabel } from "@gtkx/jsx/gtk";
import bodyFont from "../data/fonts/Inter-Regular.otf?font";

<GtkLabel label="Bundled" style={{ fontFamily: `"${bodyFont}"` }} />;
```
