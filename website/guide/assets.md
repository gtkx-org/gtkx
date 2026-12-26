---
title: "Assets"
description: "Bundle images, icons, fonts, and settings schemas with a GTKX application."
---

# Assets

Import application assets from source files so GTKX can include them in development and production builds.

## Import an asset

<span id="import-project-data"></span>Import each asset with a relative path and a query that says how GTKX bundles it:

```ts [src/app.tsx]
import logoPath from "../data/logo.png?resource";
import saveIcon from
    "./icons/scalable/actions/save.svg?icon=example-save-symbolic";
import templatePath from "../data/template.txt?url";
import bodyFont from "../data/fonts/Inter-Regular.otf?font";
import schema from "../data/com.example.Tasks.gschema.xml";
```

## Resources

[`?resource`](/reference/@gtkx/cli/env/_resource/) bundles a file of any type, such as an image, text, JSON or a shader, and returns its GResource path. Pass the path to an API that reads resources, such as `<GtkImage resource={logoPath} />` or `Gdk.Texture.newFromResource(logoPath)`, and convert it to a `resource://` URI only when an API requires one.

## Icons

`?icon` returns an icon name and registers the bundled icon with the app's private theme path, so the name works wherever GTK takes one, as in `<GtkButton iconName={saveIcon} />`. Keep icons under `icons/<size>/<context>/` or `icons/hicolor/<size>/<context>/` to preserve theme layout.

Keep these icons outside the `applicationIcon` directory (`data/icons` in scaffolded projects): deployment installs that directory into the system icon theme in full.

## Fonts

`?font` bundles a font and returns its family name, which a `style` prop takes as `fontFamily`; see [Use a bundled font](/guide/css#use-a-bundled-font).

## Files and text

<span id="production-build-output"></span>`?url` provides a real file path, such as for `Gio.File.newForPath(templatePath)`. `?raw` provides a file's text, and `?inline` inlines it into the bundle. For the path of a script that a library runs in a worker, use [`?worker&url`](/guide/workers#moving-work-to-a-worker), which bundles the script's imports with it.

## Settings schemas

Import the application's own `.gschema.xml` without a query. GTKX compiles and bundles the schema and generates its types beside it, and the import returns the module the settings hooks read keys through, as in `useSetting(schema, "color-scheme")`; see [Your app's schema](/guide/settings#your-app-s-schema).

<span id="read-system-settings-schemas"></span>To read the settings of a schema installed on the system, such as `org.gnome.desktop.interface`, see [System schemas](/guide/settings#system-schemas).

## Types

<span id="development-restarts"></span>The scaffold's `src/gtkx-env.d.ts` types the queries above and stylesheet imports.
