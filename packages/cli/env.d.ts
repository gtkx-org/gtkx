/**
 * Ambient types for asset imports with the `?resource`, `?icon`, `?font`, `?url`, `?worker&url`, `?raw` and
 * `?inline` queries, and for CSS imports.
 *
 * @packageDocumentation
 */
/// <reference types="vite/types/importMeta.d.ts" />
/// <reference types="@gtkx/react/env" />

/**
 * Bundles a file of any type as a GResource. Its resource path starts with the configured application ID, as
 * `/com/example/Tasks` does for `com.example.Tasks`, followed by the file's path in the project; the `applicationId`
 * prop of an application element does not change it. `?resource=/exact/path` chooses another path, such as that of the
 * `style.css` that [Adwaita loads](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/class.Application.html#automatic-resources)
 * from the application's resource base path. A stylesheet imported this way is bundled unchanged, so import each file
 * that its `url()` and `@import` name at the matching path.
 *
 * @module
 */
declare module "*?resource" {
    /** GResource path of the bundled asset. */
    const path: string;
    export { path };
    export default path;
}

/**
 * Bundles an icon into the app's private icon theme. `?icon=name` chooses its name; the file name is the default. The
 * build fails when two files claim one name, so a library gives its icons names that start with its own.
 *
 * An icon under `icons/<size>/<context>/` or `icons/hicolor/<size>/<context>/`, such as `icons/scalable/actions/`,
 * keeps its size and context in the theme. GTK uses an icon from any other directory only when no theme has the name.
 *
 * @module
 */
declare module "*?icon" {
    /** Icon-theme name of the bundled asset. */
    const iconName: string;
    export default iconName;
}

/**
 * Bundles a font with the app and makes its family available to Pango. Import a font for its side effect when it only
 * supplies characters that the app's other fonts lack.
 *
 * @module
 */
declare module "*?font" {
    /**
     * Font family name of the bundled font. Importing the module bundles the font file with the application and
     * puts it where fontconfig finds it, so the family is available to Pango without any runtime registration.
     * Put the name in quotes in CSS and in the `fontFamily` of a `style` prop, which reject an unquoted name with a
     * word that starts with a digit.
     */
    const fontFamily: string;
    export default fontFamily;
}

/**
 * Provides a stylesheet's file path without installing the stylesheet.
 *
 * @module
 */
declare module "*.css?url" {
    /**
     * Absolute filesystem path of the source stylesheet under `gtkx dev` or the emitted stylesheet once built,
     * imported without installing it on the default display.
     */
    const styleSheetUrl: string;
    export default styleSheetUrl;
}

/**
 * Provides a file's path on disk.
 *
 * @module
 */
declare module "*?url" {
    /** Absolute filesystem path of the source file under `gtkx dev` and Vitest, or of the emitted copy once built. */
    const url: string;
    export default url;
}

/**
 * Provides the path of a script that runs in a worker or a child process, for a library that starts it itself.
 * `gtkx build` bundles the script with what it imports.
 *
 * @module
 */
declare module "*?worker&url" {
    /** Absolute filesystem path of the source script under `gtkx dev` and Vitest, or of the bundled one once built. */
    const url: string;
    export default url;
}

/**
 * Imports a file's text.
 *
 * @module
 */
declare module "*?raw" {
    /** Text content of the file. */
    const text: string;
    export default text;
}

/**
 * Inlines a file into the bundle.
 *
 * @module
 */
declare module "*?inline" {
    /** Content of the file inlined into the bundle: a stylesheet's text, or a data URL for any other file. */
    const content: string;
    export default content;
}

/**
 * Installs a plain stylesheet's rules globally for the app's lifetime. A relative `url()` bundles the file it names as
 * a GResource, and a relative `@import` loads that stylesheet before the file's own rules. A CSS module (`.module.css`)
 * is rejected.
 *
 * @module
 */
declare module "*.css" {}
