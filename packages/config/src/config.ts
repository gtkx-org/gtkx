import type { PluginOption } from "vite";
import { createDefineConfig, type InputConfig } from "c12";
import { defu } from "defu";
import { resolve } from "node:path";
import { z } from "zod";
import type { ControlledProp } from "./controlled-props.ts";
import { configError, isRecord } from "./config-error.ts";
import { type DeployOptions, deploySchema } from "./deploy.ts";
import { girLibrary, text, textList } from "./schema-text.ts";
import { resolveUserEventSignals } from "./user-event-signals.ts";

/** Object form of the `reactCompiler` config key, forwarded to `babel-plugin-react-compiler`. */
type ReactCompilerOptions = {
    /**
     * Which functions the React Compiler processes.
     *
     * @defaultValue `"infer"`, the React Compiler's own default
     */
    compilationMode?: "all" | "annotation" | "infer" | "syntax" | undefined;
    /**
     * Which React Compiler diagnostics fail the build.
     *
     * @defaultValue `"none"`, the React Compiler's own default
     */
    panicThreshold?: "all_errors" | "critical_errors" | "none" | undefined;
};

/**
 * The React Compiler options the build passes to `babel-plugin-react-compiler`, with the React version
 * GTKX targets filled in.
 */
type ResolvedReactCompilerOptions = ReactCompilerOptions & {
    /** React major version the compiler emits for. */
    target: "19";
};

/**
 * GTKX project configuration authored in `gtkx.config.ts` and validated when loaded.
 *
 * The file is an ES module, `.ts`, `.mts`, `.js` or `.mjs`, whose default export is the configuration, and the local
 * files it imports are ES modules too. Node.js strips the types of a TypeScript file as it loads it, so the file must
 * use erasable syntax. A JSON, JSONC, JSON5, YAML or TOML file works as well.
 *
 * [Configuration and Codegen](https://gtkx.dev/v2/guide/configuration-and-codegen) shows how to set up the file
 * and what codegen generates from it.
 */
type Config = {
    /**
     * Additional GIR libraries to bind, such as `WebKit-6.0`.
     * Adwaita and GTK are included implicitly and must not be listed. Codegen fails for a library that needs another
     * version of a namespace than the bindings hold, such as `Vte-2.91`, which needs GTK 3.
     *
     * The bindings open the shared libraries of these libraries in the listed order when the first namespace is
     * imported, before GTK. A library that must be loaded before GTK, such as `Gtk4LayerShell-1.0`, therefore works
     * without `LD_PRELOAD`; list it before any other library that depends on GTK. An app fails to start when one of
     * these libraries is missing.
     *
     * Apps that share bindings, as those of a workspace do, each open only their own list. A script that Node runs
     * without `gtkx dev`, `gtkx build` or Vitest opens the list of the app whose directory it runs in.
     *
     * @defaultValue None: GTKX binds `Adw-1`, `Gtk-4.0` and the libraries they depend on
     */
    libraries?: string[] | undefined;
    /**
     * Additional GIR search directories, searched before the system ones. Relative paths are resolved from the
     * project root. With Glitter, its GIR files come first. A GIR file newer than the installed library changes the
     * declarations, not the library that runs the app.
     *
     * Bindings load a library's functions from the shared libraries its GIR lists in the `shared-library` attribute.
     * When the GIR has no such attribute, codegen takes the list from the library's typelib, as GJS does. It looks for
     * the typelib beside the GIR, then in the typelib directory of the prefix the GIR is installed in, such as
     * `/opt/example/lib/girepository-1.0` for `/opt/example/share/gir-1.0`, then on `GI_TYPELIB_PATH` and in the
     * system typelib directories. Codegen fails for a library with functions to bind when it finds neither.
     *
     * When a listed library is the path of a file in a system library directory, such as
     * `/usr/lib/libastal-bluetooth.so.0.1.0`, codegen records the file's soname instead, so the app also finds the
     * library where another distribution or a Flatpak installs it. It does the same for a file name
     * that is not a soname, such as `libskk` or `libgranite-7.so.7.8.1`, when the file is in a system library directory.
     * The dynamic linker loads any other path as written.
     *
     * @defaultValue None: GTKX searches the directories in `GI_GIR_PATH`, the `gir-1.0` directories under
     * `XDG_DATA_HOME`, `XDG_DATA_DIRS` and `/usr/share`, as `g-ir-scanner` does, then the GIR directories pkg-config
     * reports for `gobject-introspection-1.0`
     */
    girPath?: string[] | undefined;
    /**
     * Whether the project uses [Glitter](https://github.com/gtkx-org/glitter), GTKX's own build of GTK and libadwaita,
     * instead of the system's. `future.v3UseGlitter` describes what that changes. With `false`, the app meets the
     * defects of GTK and libadwaita that Glitter corrects.
     *
     * Glitter comes from the `@gtkx/glitter` package, which the project must install with `true`. The version of the
     * package is the release of Glitter that the project uses. Projects that share their bindings, such as the apps of
     * a pnpm workspace, must use the same release and set this option alike.
     *
     * @defaultValue The value of `future.v3UseGlitter`; GTKX 3.0 will use `true`
     */
    glitter?: boolean | undefined;
    /**
     * Ids of GSettings schemas installed on the system, such as `org.gnome.desktop.interface`, to type for import as
     * `gsettings:<id>`. Codegen reads each from the first schema directory GLib searches that declares it, and fails for
     * an id that none declares. The import has the type of a project schema import; the build bundles only that
     * description, and the app reads the installed schema at runtime.
     *
     * With {@link Config.glitter}, codegen and the app read the `org.gtk.gtk4` schemas that Glitter ships instead, on
     * any system. Code that creates `Gio.Settings` itself passes `settingsSchema: lookupSettingsSchema(schema)`, with
     * the function from `@gtkx/react/settings`, because a `schemaId` finds only the system's.
     *
     * Debian and RPM packages depend on `gsettings-desktop-schemas`, which has the `org.gnome.desktop` and
     * `org.gnome.system` schemas, and without {@link Config.glitter} on GTK, which has the `org.gtk.gtk4` ones. For a
     * schema of another package, such as `gnome-settings-daemon`, list that package in {@link DeployOptions.depends}.
     * `gtkx deploy` warns about such a schema until the list for the format has an entry, and about any schema that the
     * runtime of a Flatpak lacks.
     *
     * @defaultValue None: only the schemas the project ships are typed
     * @example
     * ```ts
     * settingsSchemas: ["org.gnome.desktop.interface"],
     * ```
     */
    settingsSchemas?: string[] | undefined;
    /**
     * GApplication identifier, such as `com.example.Tasks`. Required to run or deploy the project, and to build it
     * as an application; a package that is not an application, such as a component library, leaves it out, and
     * `gtkx build` builds it as a library. An application element without an `applicationId` prop takes this one, or its
     * `$development` override under `gtkx dev`.
     *
     * The ID of production builds is also the gettext domain, which names the translation template. To give two builds
     * with different IDs, such as a release and a nightly version, the same domain and template, set it in
     * `package.json`: `"gtkx": { "translationDomain": "com.example.Tasks" }`.
     *
     * @defaultValue None: the project loads as a package, with `isApplication` set to `false`
     */
    applicationId?: string | undefined;
    /**
     * Whether to enable the React Compiler, or options passed to it. `false` disables it.
     *
     * The compiler compiles the app's sources and those of the
     * [workspace packages](https://gtkx.dev/v2/guide/workspaces#workspace-sources) it uses, but not packages installed
     * from a registry. A component library is compiled when its own `gtkx build` writes it, so set this in the
     * library's configuration. The Vitest plugin leaves test files uncompiled. `gtkx dev`, `gtkx build` and the Vitest
     * plugin warn about each function the compiler skips, with its name, the position of the code that stopped the
     * compiler and the reason. `gtkx dev` warns again each time you save the file. The compiler skips a function that
     * contains a bigint literal such as `0n`; write the literal as a module-level constant or call `BigInt()` instead.
     *
     * @defaultValue `true`
     * @example
     * ```ts
     * reactCompiler: { compilationMode: "annotation" },
     * ```
     */
    reactCompiler?: boolean | ReactCompilerOptions | undefined;
    /**
     * Whether `gtkx build` writes source maps beside the bundle and the built app applies them as it starts, so the
     * stack trace of an error names lines in the app's sources and in the files of its libraries instead of positions
     * in the minified bundle. Node.js and Deno apply them on the app's main thread; on Bun, in worker threads and in
     * forked processes, stack traces keep their positions in the bundle. Deployed packages include the maps, and with
     * them the sources they cover.
     *
     * @defaultValue `false`: stack traces point into the bundle
     */
    sourceMaps?: boolean | undefined;
    /**
     * The Vite plugins that load the app's modules.
     *
     * @defaultValue `{}`: only GTKX's own plugins
     */
    vite?: ViteOptions | undefined;
    /**
     * Whether GTKX generates project bindings. Set to `false` to reuse an installed binding store, whose libraries the
     * packages of `gtkx deploy` then require. In a project that sets it to `false`, the MCP server's API reference tools
     * answer with an error, since there are no generated bindings to document; pass another project's root as
     * `projectRoot`.
     *
     * @defaultValue `true`
     */
    codegen?: boolean | undefined;
    /**
     * Whether `gtkx dev` tells you when a newer GTKX release is available. At most once a day, after the app has
     * started, it asks the registry through the project's package manager for the release `gtkx upgrade` would move
     * the project to, and prints it when it is newer than the version the project uses. It does not ask in CI or
     * without an interactive terminal, and stays silent when the registry cannot be reached.
     *
     * @defaultValue `true`
     */
    updateNotifier?: boolean | undefined;
    /**
     * Additional signals to suppress during React property updates, keyed by GLib type name.
     * Entries extend the built-in signal lists.
     *
     * @defaultValue `{}`: only the built-in lists
     */
    userEventSignals?: Record<string, string[]> | undefined;
    /**
     * Custom element behaviors and overrides for generated components, props, and documentation.
     *
     * @defaultValue `{}`: no custom behaviors or overrides
     */
    elements?: ElementsOptions | undefined;
    /**
     * Path to an icon theme directory or a single SVG, PNG or XPM application icon file, relative to the project
     * root. A theme directory must hold an icon named after the application ID, such as
     * `hicolor/scalable/apps/<applicationId>.svg`. `gtkx dev` adds the icon to the icon theme, and deployment, which
     * requires an icon, installs it with every package. From a theme directory, it installs every file.
     *
     * @defaultValue The one `<applicationId>.svg`, `.png` or `.xpm` file in the project root, if exactly one
     * exists
     */
    applicationIcon?: string | undefined;
    /**
     * Application metadata, bundled runtime settings, and packaging options used by `gtkx deploy`.
     *
     * @defaultValue `{}`: metadata comes from `package.json` and packaging builds a Flatpak
     */
    deploy?: DeployOptions | undefined;
    /**
     * Controls the project instructions and reference files generated for coding agents.
     *
     * @defaultValue `{}`: an application gets both, a package neither
     */
    agents?: AgentsOptions | undefined;
    /**
     * Default tool selection and access mode for the project's MCP server. The `gtkx mcp` flags `--tools` and
     * `--read-only` take precedence.
     *
     * @defaultValue `{}`: every tool, app interactions included
     */
    mcp?: McpOptions | undefined;
    /**
     * Controls warnings for deprecated configuration and behavior.
     *
     * @defaultValue `{}`: every deprecation warning is shown
     */
    deprecations?: DeprecationsOptions | undefined;
    /**
     * Opts into behavior that will become the default in the next major version.
     *
     * @defaultValue `{}`: every flag is off
     */
    future?: FutureOptions | undefined;
};

/** A {@link Config} whose `applicationId` is known, as loaded for an application. */
type ApplicationConfig = Config & { applicationId: string };
/** A {@link Config} with optional blocks, such as `$development` and `$production`, that override it in one mode. */
type ConfigInput = InputConfig<Config>;

/** A named export of a module, which `elements.config` entries reference for components and props. */
type ModuleExport = {
    /** Module specifier containing the named export; relative paths start at the project root. */
    module: string;
    /** Name of the export to import from the module. */
    export: string;
};

/** The props type an `elements.config` entry adds to a generated element, and how it combines with them. */
type ElementPropsExport = {
    /** Module specifier containing the named export; relative paths start at the project root. */
    module: string;
    /** Name of the props type to import from the module. */
    export: string;
    /**
     * How the exported props are combined: `intersection` is inherited; `factory` applies only to this type.
     *
     * @defaultValue `"intersection"`
     */
    composition?: "factory" | "intersection" | undefined;
    /**
     * Props that can only be set when the element is created; changing them afterward throws.
     *
     * @defaultValue `[]`
     */
    constructOnly?: string[] | undefined;
};

/** Overrides for one GLib type in `elements.config`, keyed by its registered type name. */
type ElementConfigOptions = {
    /**
     * Component export that wraps the element of the type, and those of its subtypes, generated or registered with
     * `registerClass`: a function that takes the element and returns the component to render in its place. Subtypes
     * do not inherit it when `props.composition` is `factory`, or when they have a `component` of their own.
     *
     * @defaultValue None: no wrapper `component`
     */
    component?: ModuleExport | undefined;
    /**
     * Additional props type to combine with the generated element props.
     *
     * @defaultValue None: no extra `props` type
     */
    props?: ElementPropsExport | undefined;
    /**
     * Whether the parent container creates this element's GObject instead of the element constructing its own.
     * Subtypes inherit the setting.
     *
     * @defaultValue `false`
     */
    isLazy?: boolean | undefined;
    /**
     * Accepted child GLib type names to show in the generated element documentation.
     *
     * @defaultValue `[]`
     */
    acceptedChildTypes?: string[] | undefined;
    /**
     * GObject properties to leave out of generated props, such as properties managed by an element behavior.
     *
     * @defaultValue `[]`: every GObject property becomes a prop
     */
    omittedProps?: string[] | undefined;
    /**
     * Props that hold state the user edits, keyed by prop name as JSX spells it, each with the signal that reports a
     * change. They work as the built-in controlled props of GTK and Adwaita widgets do: each gets its `default*` prop,
     * and under `future.v3ControlledRestore` returns to its rendered value after a change the user makes. Subtypes and
     * implementers inherit them, and an entry replaces the built-in one for the same prop. Codegen fails when the type
     * has no property by that name that can be written after construction, or lacks a signal or prop the entry names.
     *
     * @defaultValue `{}`: only the built-in controlled props
     * @example
     * ```ts
     * GtkScaleButton: { controlledProps: { value: { signal: "value-changed" } } },
     * ```
     */
    controlledProps?: Record<string, ControlledProp> | undefined;
};

/** The `elements` options: custom element behaviors and per-type overrides for generated elements. */
type ElementsOptions = {
    /**
     * Path, relative to the project root, of the module whose default export is the element behavior map, written
     * with `defineElements` from `@gtkx/react/config`. It is where an app registers element behaviors; to
     * include the behaviors a component library exports, combine them with the app's own through
     * `mergeElementConfigs`. GTKX loads the module, and those that `elements.config` names, just before the first
     * module that uses `createRoot`, so a command that the entry runs without importing that module needs no display.
     * When one of them imports a module that uses `createRoot`, GTKX loads them with the entry instead. Under
     * `gtkx dev`, an edit to one of these modules, or to a module it imports, restarts the app.
     *
     * @defaultValue None: only the behaviors built into `@gtkx/react` apply
     */
    behaviors?: string | undefined;
    /**
     * Element configuration overrides keyed by GLib type name, such as `GtkWidget`.
     *
     * @defaultValue `{}`
     */
    config?: Record<string, ElementConfigOptions> | undefined;
};

/** The `agents` options: which files codegen maintains for coding agents. */
type AgentsOptions = {
    /**
     * Whether codegen maintains the GTKX rules in `AGENTS.md` and creates a missing `CLAUDE.md` import.
     * `false` removes rules written earlier, deleting `AGENTS.md` and the `CLAUDE.md` import when nothing else
     * remains.
     *
     * @defaultValue `true` for an application, `false` for a package without an `applicationId`
     */
    rules?: boolean | undefined;
    /**
     * Whether codegen writes the generated element reference to `.gtkx/reference` and links it from the rules.
     * `false` removes a reference generated earlier.
     *
     * @defaultValue `true` for an application, `false` for a package without an `applicationId`
     */
    reference?: boolean | undefined;
};

/** The `mcp` options: the tools `gtkx mcp` offers by default and whether it may interact with the app. */
type McpOptions = {
    /**
     * Tool name patterns applied in order: `*` matches any text and a leading `!` excludes matches.
     * Omitted, empty, or exclusion-only lists start with all tools; other lists start with none.
     * `gtkx mcp --tools` overrides it.
     *
     * @defaultValue `[]`: every tool
     * @example
     * ```ts
     * tools: ["gtkx_*", "!gtkx_take_screenshot"],
     * ```
     */
    tools?: string[] | undefined;
    /**
     * Whether the MCP server exposes only inspection and reference tools, excluding app interactions.
     * `gtkx mcp --read-only` overrides it.
     *
     * @defaultValue `false`
     */
    readOnly?: boolean | undefined;
};

/** The `vite` options: the project's own Vite plugins. GTKX takes no other Vite option. */
type ViteOptions = {
    /**
     * Plugins that `gtkx dev`, `gtkx storybook`, `gtkx build` and the Vitest plugin apply to the app's modules, for
     * example to import a file type that GTKX does not load. They run in the order listed, before GTKX's own plugins
     * with the same `enforce`.
     *
     * In development and tests, Node.js loads the modules of worker threads and child processes without them. A
     * component library is built without them too, so an app that uses the library lists the plugins that the library's
     * files need.
     *
     * @defaultValue `[]`
     * @example
     * ```ts
     * vite: { plugins: [mdx()] },
     * ```
     */
    plugins?: PluginOption[] | undefined;
};

/** The `deprecations` options: which deprecation warnings stay silent. */
type DeprecationsOptions = {
    /**
     * Deprecation identifiers whose warnings are suppressed. There are currently no accepted identifiers.
     *
     * @defaultValue `[]`
     */
    silence?: never[] | undefined;
};

/** The `future` options: behavior that will become the default in GTKX 3.0. */
type FutureOptions = {
    /**
     * Whether props that hold state the user edits, such as `text` on an entry or `active` on a check button, return
     * to their rendered value after every change the user makes, unless a handler renders the new value. Leaving such
     * a prop out, or passing `undefined`, leaves the value to the widget.
     *
     * An update made after the handler returns, such as inside `startTransition`, after an `await` or from a timer,
     * comes after the restore. Text typed before it commits is then missing from the field, as in a controlled input of
     * React DOM.
     *
     * The flag covers `text` on editable widgets, such as `GtkEntry`, `AdwEntryRow` and `GtkSpinButton`, and on text
     * buffers, such as `GtkTextBuffer` and `GtkSourceBuffer`, but not text given to a buffer as children; `active` on
     * `GtkCheckButton`, `GtkToggleButton`, `GtkSwitch`, `AdwSwitchRow` and `GtkMenuButton`; `value` on `GtkSpinButton`,
     * `GtkAdjustment` and `AdwSpinRow`; `selected` on `GtkDropDown`, `AdwComboRow` and `AdwSidebar`; `expanded` on
     * `GtkExpander` and `AdwExpanderRow`; `enableExpansion` on `AdwExpanderRow`; `page` on `GtkNotebook`;
     * `visiblePageName` on `AdwPreferencesDialog` and `AdwPreferencesWindow`; `position` on `GtkPaned`; `date` on
     * `GtkCalendar`; `rgba` on `GtkColorDialogButton`; `fontDesc`, `fontFeatures` and `language` on
     * `GtkFontDialogButton`; and `visible` on windows and popovers, but not on Adwaita dialogs, which are widgets. A
     * `value` on the adjustment of a scrolled window therefore fixes its scroll position. A pane's `position` stays
     * within the range its size allows: a position out of reach settles on the nearest one the pane accepts, and the
     * pane returns to the rendered position once it has room. A calendar changes its `date` when the user turns to
     * another month too, which `onNotifyDate` reports and `onDaySelected` does not.
     *
     * In `@gtkx/components`, leaving `selectedIds` or `expandedIds` out of `ListView`, `GridView` and `ColumnView`
     * leaves the selection or the expansion to the user, as leaving `selectedId` out of `DropDown` does.
     *
     * A text buffer keeps its undo history: the text GTKX writes back after an edit, whether it restores the old text
     * or shows text the handler transformed, belongs to that edit, so one undo takes back both. An undo of an edit that
     * GTKX restored changes nothing. Text the app renders on its own, such as a newly opened file, replaces the history.
     *
     * GTKX refuses the close request of a window given `visible`. Rendering `visible={false}` from `onCloseRequest`
     * hides the window and keeps the app running. An `onCloseRequest` handler that returns `true` still keeps the window
     * as it is, and once `visible` is removed, the window closes. The refusal comes after GTK's default handler, so a
     * handler that `useSignal` connects with `isAfter` never sees the request. With `hideOnClose`, GTK hides the window
     * before GTKX can refuse the close, and GTKX shows it again unless the app renders `visible={false}`.
     *
     * GTK closes a popover it has no room for. GTKX opens such a popover once each time the app renders it, then leaves
     * it closed.
     *
     * @defaultValue `false`: these props are written only when their rendered value changes, so a change the handler
     * ignores stays, and removing one the app rendered resets it to its default where GTKX knows one, and closes a
     * popover. The collection views keep an omitted `selectedIds` or `expandedIds` empty.
     */
    v3ControlledRestore?: boolean | undefined;
    /**
     * Whether the setter `useSetting` returns throws when GSettings refuses the write: a value outside the key's
     * range, a value of another type than the installed key's, or a key that is not writable.
     *
     * @defaultValue `false`: the key keeps its value, and GTKX logs a warning in development
     */
    v3SettingWriteErrors?: boolean | undefined;
    /**
     * Whether `show` on the controller `useToast` returns throws while no `ToastOverlay` is mounted under its
     * `ToastProvider`, before the overlay mounts or after it unmounts. It never throws once the provider has unmounted.
     *
     * @defaultValue `false`: `show` returns a toast that is never shown and whose `onButtonClicked` and
     * `onDismissed` never run, and GTKX logs a warning in development
     */
    v3ToastShowErrors?: boolean | undefined;
    /**
     * Whether an `AdwStyleManager` element that GTKX constructs throws. Such an element constructs a style manager
     * beside the one libadwaita keeps for the display: without `display` it changes nothing on screen, and with it,
     * it overrides the display's color scheme behind the back of that style manager. The `styleManager` prop of
     * `AdwApplication` takes the element without constructing one.
     *
     * @defaultValue `false`: the element constructs its style manager, and GTKX logs a warning in development
     */
    v3StyleManagerElementErrors?: boolean | undefined;
    /**
     * Whether an element throws when its library does not support the place it is given among the children of its
     * parent, or a change to that place, instead of rendering with GTK criticals, without its own props, in place of
     * its parent's content or with stale children. The flag covers a `GtkListBoxRow`, such as an `AdwActionRow`, that
     * is neither the child of a `GtkListBox` nor of a widget that places it in one; a gutter renderer, such as
     * `GtkSourceGutterRendererText`, outside a `GtkSourceGutter`; an `AdwButtonContent` with no `GtkButton` above it;
     * a layout child element, such as `GtkGridLayoutChild`, under a parent whose layout manager makes no layout
     * children of its type; a page element, such as `GtkStackPage` or `AdwTabPage`, under a parent that does not create
     * its page; a child that a window or dialog building its own content, such as `AdwPreferencesDialog` or
     * `GtkAboutDialog`, would show in place of that content; and a section of an `AdwShortcutsDialog` or an item of a
     * section that is removed, moved or added before another, since libadwaita can only add one after the others. Give
     * the dialog a `key` that changes with its sections instead, so React builds a new one.
     *
     * @defaultValue `false`: such an element renders as it does without the flag, with GTK's criticals, without its
     * own props, in place of its parent's content, or with a shortcuts dialog's children as libadwaita leaves them, and
     * GTKX logs a warning in development
     */
    v3ChildPlacementErrors?: boolean | undefined;
    /**
     * Whether the garbage collector frees the JavaScript object of a GObject that native code still holds, once
     * JavaScript no longer references it and no JavaScript state is stored on it, as GJS does. The GObject gets a new
     * JavaScript object when it reaches JavaScript again, so a `WeakMap`, `WeakSet`, `WeakRef` or
     * `FinalizationRegistry` that held the old one no longer finds it. A JavaScript object stays while native code
     * holds its GObject once it has state: a property assigned to it, a function written to one of its callback
     * properties, a signal handler connected through it, or the instance of a class passed to `registerClass`. A
     * property added with `Object.defineProperty` does not count.
     *
     * @defaultValue `false`: every JavaScript object stays while native code holds its GObject
     */
    v3CollectWrappers?: boolean | undefined;
    /**
     * Whether a production build leaves the environment alone: the bundle no longer prepends its own directory to
     * `GSETTINGS_SCHEMA_DIR` and `XDG_DATA_DIRS` as it starts. The app still finds what it bundles. It finds its
     * settings schemas through the schema source each schema import has, which `SettingsProvider` and the functions
     * of `@gtkx/react/settings` look them up in; the icons it bundles from `applicationIcon` through the search path an
     * application element adds to the icon theme as the application starts up; and the fonts it imports with `?font`
     * through the files those imports add to Pango's font map.
     *
     * Code that relied on the variables must change. Code that creates `Gio.Settings` itself passes
     * `settingsSchema: lookupSettingsSchema(schema)` instead of `schemaId`, because
     * `Gio.SettingsSchemaSource.getDefault()` no longer lists the bundled schemas. `GLib.getSystemDataDirs()` no longer
     * lists the bundle's directory, and neither does the environment of the processes the app starts, so the app must
     * pass that path to a child process that needs it.
     *
     * @defaultValue `false`: the bundle prepends its own directory to `GSETTINGS_SCHEMA_DIR` and `XDG_DATA_DIRS` as
     * it starts, which reaches GLib on Node and Deno but not on Bun
     */
    v3UntouchedEnvironment?: boolean | undefined;
    /**
     * Whether every pointer helper of `@gtkx/testing` moves the pointer onto its target first, as `userEvent.hover`
     * does: the widgets the pointer leaves get `leave`, the target and its ancestors get `enter` and a motion to the
     * point, and only then does the helper press or scroll there. A helper skips the move when the pointer is at that
     * point already, so `hover` followed by `click` on the same widget gives one `enter`. A pointer that moves while
     * pressed, as in `drag`, crosses from the widget it was pressed on onto the widget under it at the release, and a
     * release token of `pointer` first moves the held pointer onto the widget it names. `hover` and `unhover` with a
     * button held send only motion to the widget that took the press, and the crossing waits for the release. The
     * pointer stays where the last helper left it: the widgets under it keep the `:hover` state, and their motion
     * controllers' `containsPointer` returns `true`. When the widget under it is hidden or removed, the pointer leaves
     * it at once and enters the widget now under it. `drop` and `dragAndDrop` press with the display's pointer
     * instead: `drop` first moves the pointer off the window, as a drag from another app starts outside it, and
     * `dragAndDrop` moves it onto the source and leaves the widgets there once the drag has begun. The pointer tools of
     * the MCP server that `gtkx dev` runs follow the app's flag.
     *
     * @defaultValue `false`: the helpers other than `hover` and `unhover` press or scroll where they are asked without
     * moving the pointer first, and `hover` gives no widget the `:hover` state.
     */
    v3PointerCrossings?: boolean | undefined;
    /**
     * Whether `userEvent.keyboard`, `userEvent.tab` and the keys `userEvent.type` takes in braces reach GTK as real
     * keys: GDK builds each key's `Gdk.KeyEvent` from the key of the keyboard layout that types it, and the window's
     * surface emits it as GDK emits a key from the compositor, so GTK runs its own propagation, input methods,
     * bindings, shortcuts, mnemonics, default activation and focus moves. GTK translates a key pressed with Shift held,
     * so `{Shift>}a` arrives as `A`, and a key that the layout types only with Shift, such as `A`, gets a Shift press
     * before it and a Shift release after it while Shift is up, as a typist presses them. A character that the layout
     * lacks, or types only at an AltGr level, is committed to the focus widget's input method, as an input method
     * commits it, so no key controller receives a key for it, and throws when that widget has none. Any other key that
     * the layout lacks, such as `{F13}` on a US layout, throws before any key is sent. The keys never leave the
     * process, so they need no compositor and reach no other client. `modifierState` of the keyboard's `Gdk.Device`
     * reports the modifiers that a test holds, and notifies when they change. The key tools of the MCP server that
     * `gtkx dev` runs follow the app's flag.
     *
     * @defaultValue `false`: `keyboard` finds the controllers a key would reach and calls them, and reproduces what
     * GTK would do with the key afterwards. `tab` moves the focus without pressing a key, and `modifierState` does not
     * report held modifiers.
     */
    v3RealKeyEvents?: boolean | undefined;
    /**
     * Whether `@gtkx/testing` names a widget as screen readers such as Orca speak it: by the name GTK exposes to them,
     * or, when that is empty, by the names of its `labelled-by` targets, taking the text of a target that has none.
     * Role queries with `name`, `getByLabelText`, `toHaveAccessibleName`, `toHaveAccessibleDescription`,
     * `toHaveAccessibleErrorMessage`, the roles that errors and `prettyRoles` print, and the widget tree of the MCP
     * server that `gtkx dev` runs all follow it. A button is then named by all of its content. The button inside a
     * menu, scale or dialog button has the outer widget's name, and a widget labelled by an entry or a scale is named
     * by its text or value, with a dot for each character of a password while the entry hides it. Printed trees, MCP
     * answers and failure messages keep the dots while the entry shows the password. A font dialog button's font, an
     * `AdwPreferencesPage` title, the outer row of an `AdwExpanderRow` and presentation labels name nothing, and a
     * widget that is unmapped or hidden from the accessibility tree has no name.
     *
     * Role queries skip a widget whose role is `NONE` or `PRESENTATION` together with everything inside it, because
     * GTK leaves both out of the accessibility tree, and `isInaccessible` returns `true` for them. The system's
     * libadwaita puts the button of an `AdwSpinRow` inside such a widget, so `getByRole` finds it there only with
     * `hidden: true`.
     *
     * With `v3UseGlitter`, the `accessibleLabel` of a button, a drop-down, an expander, a tree expander or the child of
     * a `GtkFrame` is its name. An expander without one is named by its title, a widget whose `labelled-by` targets have
     * no text is named by its own label, and an open popover adds nothing to the name of its button. The system's GTK
     * ignores the `accessibleLabel` of these widgets when they show a text or the frame has a label. It names an
     * expanded `GtkExpander` by its title and its content, ignores the label of a widget with such targets, and counts
     * an open popover as content.
     *
     * @defaultValue `false`: `@gtkx/testing` computes names itself, and can name a widget that GTK leaves unnamed
     * from its label property, `title` or the labels inside it. Role queries skip only widgets with `accessibleHidden`
     * and what is inside them.
     */
    v3SpokenNames?: boolean | undefined;
    /**
     * Whether the widget trees that `@gtkx/testing` prints show the accessible name, description and states of each
     * widget, as `accessible-name`, `accessible-description`, `accessible-checked`, `accessible-pressed`,
     * `accessible-selected`, `accessible-expanded`, `accessible-busy`, `accessible-invalid` and `accessible-required`.
     * An icon button without a name then looks different from one named "Delete". A name that equals the text printed
     * for the widget is left out, and so is a state that is off. `screen.debug`, `prettyWidget`, `logWidget`, failed
     * queries and snapshots print these trees, so stored snapshots of widgets must be updated once.
     *
     * The names follow `v3SpokenNames`. The widget tree of the MCP server that `gtkx dev` runs has these attributes
     * with or without the flag. A name or description that holds a password has a dot for each of its characters, also
     * while the field shows the password.
     *
     * @defaultValue `false`: of the states, the trees show only that a widget is disabled or hidden
     */
    v3AccessibleTreeAttributes?: boolean | undefined;
    /**
     * Whether a signal handler receives an array without the separate argument that holds its length, as methods and
     * callbacks do, and what a `GObject.Value` argument holds rather than the value object, as methods return it. An
     * `open` handler on `Gio.Application` then receives `(files, hint)`, and the `onDrop` handler of a
     * `GtkDropTarget` receives what was dropped, such as a `Gdk.Texture` or a `Gdk.FileList`, typed `unknown` for
     * `instanceof` to narrow. The handler may keep that value after it returns. Emitting a signal takes the same
     * arguments, so `application.emit("open", files, hint)` passes the length of `files` itself. A `GObject.Value`
     * argument accepts a plain value and infers its GType; pass a `GObject.Value` when the signal needs another one,
     * such as `guint` for a number.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace,
     * must set it alike.
     *
     * @defaultValue `false`: a signal handler receives the length of an array as a separate argument, and the
     * `GObject.Value` itself, which stays valid only until the handler returns. A signal that takes an array with its
     * length cannot be emitted.
     */
    v3SignalHandlerArguments?: boolean | undefined;
    /**
     * Whether a method of an interface that a class implements replaces the method of the same name the class
     * inherits, as in GJS. `activateAction` on a `Gtk.ApplicationWindow` then calls `Gio.ActionGroup`'s, which
     * activates an action of the window's own group by its unprefixed name and returns nothing, instead of
     * `Gtk.Widget`'s, which takes prefixed names such as `win.save` and `app.quit` and returns whether it found the
     * action. Call the inherited method through its class instead, as in
     * `Gtk.Widget.prototype.activateAction.call(window, "win.save", null)`. An interface method meant only for
     * implementers, such as `Gtk.Native`'s `realize`, does not replace the inherited one.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace,
     * must set it alike.
     *
     * @defaultValue `false`: the inherited method keeps the name, and the interface's method is called through the
     * interface's prototype, as in `Gst.ChildProxy.prototype.getProperty.call(bin, "sink::sync")`
     */
    v3InterfaceMethodPrecedence?: boolean | undefined;
    /**
     * Whether a `GPtrArray`, `GArray` or `GByteArray` that a function returns, directly or through an out argument,
     * is `null` when C gives NULL, as its `| null` type says and as GJS does. Only results the GIR marks nullable
     * change: `Gio.TlsCertificate.getDnsNames` then returns `null` when the certificate cannot provide the names,
     * which differs from an empty array of names.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace,
     * must set it alike.
     *
     * @defaultValue `false`: such a result is an empty array when C gives NULL, or an empty `Uint8Array` for a
     * `GByteArray`
     */
    v3NullArrayReturns?: boolean | undefined;
    /**
     * Whether the method that GIR names as a property's getter returns what the property reads, so both include
     * `null` when the property can hold NULL. `Gtk.AlertDialog.getMessage` then returns `string | null`, as the
     * `message` property does, because a new dialog has no message. A getter that GTKX knows never returns NULL, such
     * as `Gtk.TextView.getBuffer`, returns a type without `null`, and so does its property. The `name` of a
     * `Gtk.Widget` is the exception: its getter never returns `null`, but an `Adw.PreferencesPage` can read it there.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace,
     * must set it alike.
     *
     * @defaultValue `false`: a getter returns the type its GIR annotation gives, which can leave out a `null` that the
     * getter returns, as `Gtk.AlertDialog.getMessage` does
     */
    v3NullableGetters?: boolean | undefined;
    /**
     * Whether the project uses [Glitter](https://github.com/gtkx-org/glitter), GTKX's own build of GTK and libadwaita,
     * instead of the system's. Codegen then generates the bindings from Glitter's GIR files, and `gtkx dev`,
     * `gtkx storybook` and Vitest load its libraries into the app and into the Node.js processes it forks.
     * `gtkx build` copies them into the `glitter` directory beside the bundle, where the built app and its processes
     * find them. Every package that `gtkx deploy` makes has them there too, so a Debian or RPM package depends on
     * the libraries that Glitter needs from the system instead of on GTK and libadwaita. A source Flatpak builds them
     * from source into `/app/lib` instead.
     *
     * Glitter comes from the project's `@gtkx/glitter` package. The `glitter` option wins over this flag.
     *
     * Without the package, GTKX downloads Glitter 50.52 from GitHub into `gtkx/glitter` in the user's cache directory.
     * This download is deprecated since 2.12: install `@gtkx/glitter`, which `gtkx upgrade` does. It will be removed in
     * 3.0.
     *
     * Glitter holds GTK 4.22 and libadwaita 1.9. Its GIR files also replace those of the libraries GTK depends on, so
     * the bindings offer the API of GLib 2.84 even where the system has a later one.
     *
     * Since 2.11, GtkSourceView 5.20, VTE 0.84 and libshumate 1.6 come from Glitter too, for a project that has
     * `GtkSource-5`, `Vte-3.91` or `Shumate-1.0` in `libraries`, or a library whose GIR file includes one of them, such
     * as `Spelling-1`. A project with `codegen: false` that has no GIR file for such a library must list what the
     * library includes. A terminal of this VTE supports only UTF-8. Other libraries still come from the system, and so
     * does GStreamer, which `GtkVideo` and `GtkMediaFile` need in version 1.24 or later to play files.
     *
     * Glitter's GTK and libadwaita give some widgets another role, name or state, which the queries of `@gtkx/testing`
     * follow:
     *
     * - A menu item that shows a boolean state has the role `MENU_ITEM_CHECKBOX` instead of `MENU_ITEM`. One that has a
     *   target and whose action has a state, such as `win.color-scheme::dark`, has the role `MENU_ITEM_RADIO`.
     * - The `alternativeText` of a `GtkPicture` is its name instead of its description.
     * - The open tab of an `AdwInlineViewSwitcher` has the state `selected` instead of `checked`.
     * - Since Glitter 50.42, the text of a `GtkTextView` has the character U+FFFC in place of each widget or picture in
     *   it.
     * - Since Glitter 50.46, a `GtkEditableLabel` and the text field inside it have the role `TEXT_BOX`, and a
     *   `GtkCalendar` has the role `GROUP`.
     * - Since Glitter 50.46, the focused row of a list view stays in the tree when it is scrolled out of view.
     * - Since Glitter 50.47, an `AdwSpinRow` has the role `LIST_ITEM` instead of `PRESENTATION`, and the tabs of an
     *   `AdwTabOverview` have the role `TAB` and the title of their page as their name.
     * - Since Glitter 50.48, a row of a list view that cannot be selected has no selected state.
     *
     * Since Glitter 50.41, `Gio` no longer has `DesktopAppInfo`, `FileDescriptorBased`, `UnixInputStream`,
     * `UnixOutputStream`, `UnixFDMessage`, `UnixMountMonitor` and the functions for Unix mounts, such as
     * `unixMountsGet`. Add `GioUnix-2.0` to `libraries` and import them from `@gtkx/gi/giounix`, where they have no
     * `Unix` prefix, as in `GioUnix.InputStream`.
     *
     * Since Glitter 50.44, the keyboard focus moves differently too:
     *
     * - An arrow key that has no row left in a list view emits `keynav-failed`, which rings the error bell unless a
     *   handler returns `true`.
     * - Tab stops at the controls in the section headers of a list view, so that a window can open with the focus there.
     * - Shift+Tab enters a list view at its last row without selecting that row.
     * - A text field that gets the focus back when a dialog, a sheet or a sidebar closes keeps its cursor and selection,
     *   where libadwaita otherwise selects all of its text.
     * - An `AdwBottomSheet` takes the focus when it opens, and Tab turns the page of an `AdwCarousel`.
     * - Since Glitter 50.46, Enter in the search field of a drop-down or an `AdwComboRow` selects the first match.
     * - Since Glitter 50.47, Tab and the arrow keys skip a row, a flow box child or a radio button that cannot take the
     *   focus, and Tab goes through a horizontal box from right to left in a right-to-left layout.
     * - Since Glitter 50.47, a list box no longer selects the row that gets the focus because the focused widget is
     *   hidden.
     * - Since Glitter 50.48, End and Home scroll a list view to its edge also when the focus is there already.
     * - Since Glitter 50.48, Escape closes the open sidebar of a collapsed `AdwOverlaySplitView` before it leaves the
     *   page or closes the dialog around it.
     *
     * Since Glitter 50.47, a window that takes its size from a `GtkConstraintLayout` opens at the natural sizes of the
     * children, which can be larger. The CSS node `contents` draws the box of GtkSourceView's popups, so a style for
     * `GtkSourceAssistant` may have to select `GtkSourceAssistant > contents`.
     *
     * Glitter's GIR files correct some types. `GLibUnix.openPipe` and `GLib.unixOpenPipe` take only the flags, and
     * return the descriptors of the pipe after the boolean. `GLibUnix.signalAddFull` is `signalAdd`, and `GLib.Bytes`
     * has `newFromBytes` only as a static method. The `buffer` of a `GtkSource.Completion` is a `GtkSource.Buffer`.
     * These also include `null`:
     *
     * - the results of `Gdk.Event.getEventSequence`, `GdkPixbuf.PixbufAnimation.getStaticImage`,
     *   `Gio.AppInfo.getSupportedTypes`, and `lookupCertificateIssuer` and `lookupCertificateForHandleAsync` of
     *   `Gio.TlsDatabase`
     * - the results of the virtual methods `vfuncRead` and `vfuncReadUserValue` of `Gio.SettingsBackend`
     * - the `keys` of `Gio.Settings.vfuncChangeEvent`, and the `connection` of `Gio.BusNameLostCallback` and
     *   `Gio.BusNameVanishedCallback`
     * - the description, location, state message and default page size of a `Gtk.Printer`, and the `error` of
     *   `Gtk.PrintJobCompleteFunc`
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace,
     * must set it alike.
     *
     * @defaultValue `false`: the bindings are generated from the system's GIR files, and the app loads the system's
     * GTK and libadwaita
     */
    v3UseGlitter?: boolean | undefined;
    /**
     * Whether going back from the content of a collapsed split view navigator of `@gtkx/navigation` to its sidebar
     * keeps the content screens mounted, as `AdwNavigationSplitView` keeps its content page. Opening one of them again
     * shows it with its state and that of the navigators inside it, and widening the panes shows the content beside the
     * sidebar. Opening another content screen from the sidebar pushes it above them, as on a wide split view; `reset`
     * replaces them, and `popToTop` removes them.
     *
     * While the sidebar shows, the navigator's state keeps the content routes and its `index` is `0`. Read the open
     * route at `index`, as in `state.routes[state.index]`, to clear the sidebar's selection there. `usePreventRemove`
     * does not hold back a move to the sidebar, since no screen is removed. Beside the sidebar of a wide split view,
     * `goBack` still removes the first content screen and shows `contentPlaceholder`.
     *
     * @defaultValue `false`: going back to the sidebar removes the content screens and their state, and GTKX logs a
     * warning in development
     */
    v3KeptSplitViewContent?: boolean | undefined;
    /**
     * Whether the types of props, constructor properties, callback results, `GLib.VariantInput` and
     * `Gio.DBusImplementation` name every value GTKX takes there. An array is then `readonly`, so an `as const` tuple or
     * a frozen array fits, also as the `children` of a `ListItem` or the `data` of a `ListSection` of
     * `@gtkx/components`, and a JSX prop that holds a GType also takes a class or an enumeration, as in
     * `<GListStore itemType={Gtk.StringObject}>`. A prop or constructor property that holds a `GLib.Bytes` also takes a
     * `Uint8Array`, the `icon` and `verbIcon` of a menu item also take a `Gio.Icon`, the `inputStream` of a
     * `GtkMediaFile` also takes an element, and the element of a class that `registerClass` returned takes an element
     * for a property that holds an object. Code that reads such a value out of its type, as in
     * `const own: string[] = props.cssClasses ?? []`, must copy the array before it changes it, or type it as
     * `readonly`.
     *
     * The flag changes only types. It changes the generated bindings, so projects that share them, such as the apps of
     * a pnpm workspace, must set it alike.
     *
     * @defaultValue `false`: the arrays are mutable, a GType prop takes only a `GObject.Type`, the icon of a menu item
     * is a name, and a `GtkMediaFile` and the element of a registered class take only the object itself
     */
    v3WiderPropTypes?: boolean | undefined;
    /**
     * Whether the type of a result includes `null` when the library documents that it can be `NULL`, even where its GIR
     * lacks the annotation. `Gio.SimpleActionGroup.lookup` then returns `Gio.Action | null`, because the group may have
     * no such action. So do results that GTKX knows to be `NULL` without their documentation saying it, such as
     * `ICalGLib.Component.getLocation`. Report a result that is never `NULL`, so that GTKX types it without `null`.
     *
     * The same holds for the arguments that a signal handler, a callback or a virtual function receives, such as the
     * error given to the callback of `Gtk.PrintJob.send`, which is `null` for a job that was sent.
     *
     * A constructor that returns `NULL`, such as `Poppler.IndexIter.new` for a document without an outline, returns
     * `null` instead of throwing. One that throws when it fails, such as `GLib.Regex.new`, is typed without `null`. So
     * is the view that a handler of the `create-window` signal of `Adw.TabView` returns, because libadwaita refuses
     * `null`.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * @defaultValue `false`: a result or an argument has the type its GIR annotation gives, which can leave out a `null`
     * that it has at run time or include one that it never has, and a constructor typed without `null` throws when its
     * library returns `NULL`
     */
    v3NullableReturns?: boolean | undefined;
    /**
     * Whether a tree `ListView` or `ColumnView` of `@gtkx/components` keeps the `expandedIds` of rows that it does not
     * show, because a collapsed row hides them or they have not loaded yet, and expands those rows once they show.
     *
     * `onExpandedChange` then runs only when a row expands or collapses, with the ids so far plus or minus the id of
     * that row. The ids of removed items, and of rows that can no longer expand, stay as well, so leave them out where
     * only the rows that show matter.
     *
     * @defaultValue `false`: `onExpandedChange` reports only the rows that show expanded, also when `expandedIds` names
     * others, and GTKX logs a warning in development when that leaves an id out
     */
    v3KeptExpandedIds?: boolean | undefined;
    /**
     * Whether the types of `@gtkx/navigation` name exactly what its navigators take and pass. The `onCreateTab` that a
     * tab view navigator takes in `overview` then returns the name of one of its screens and the params of that screen,
     * as `openTab` takes them. The `viewSwitcher` that a tab navigator passes to a custom `header` is an element or
     * `undefined`, so it fits the `titleWidget` of an `AdwHeaderBar`.
     *
     * The flag changes only types. It changes the generated bindings, so projects that share them, such as the apps of
     * a pnpm workspace, must set it alike.
     *
     * @defaultValue `false`: `onCreateTab` returns any name and params, and `viewSwitcher` is a `ReactNode`
     */
    v3ExactNavigationTypes?: boolean | undefined;
    /**
     * Whether the choices of the `ComboRow` of `@gtkx/forms` take ids of its field's type. For a field typed
     * `"newest" | "oldest"`, an item whose id is misspelled then does not compile, and `onSelectionChanged` receives
     * `"newest" | "oldest" | null`. Type a table of such choices by the field, as in
     * `const items: ListItem<string, Values["sort"]>[]`, or declare it `as const`.
     *
     * The flag changes only types. It changes the generated bindings, so projects that share them, such as the apps of
     * a pnpm workspace, must set it alike.
     *
     * @defaultValue `false`: the ids are any `string`
     */
    v3TypedFormChoices?: boolean | undefined;
    /**
     * Whether an object exported with `Gio.exportDBusObject` closes the file descriptors a method returns once its
     * reply is sent. A descriptor that stands for a lock, such as a pipe's write end, is then released when the client
     * closes its copy.
     *
     * Return a new `Gio.UnixFDList` from each call, since the reply empties the list. To keep a descriptor open, add it
     * with `append`, which duplicates it, instead of passing it to `newFromArray`.
     *
     * @defaultValue `false`: the descriptors stay open until the list is garbage collected, and GTKX logs a warning in
     * development when a method returns a list again
     */
    v3ClosedReplyDescriptors?: boolean | undefined;
    /**
     * Whether `gtkx dev`, `gtkx storybook` and `gtkx build` ignore the project's own Vite configuration file, such as
     * `vite.config.ts`. List the Vite plugins that the app needs in `vite.plugins`. Vitest is not affected: it still
     * reads such a file in a project without a `vitest.config.ts`.
     *
     * @defaultValue `false`: the options in the file apply too, and each command that finds one logs a warning
     */
    v3IgnoredViteConfig?: boolean | undefined;
    /**
     * Whether the types of output values include every `null` that a call can leave in them, and no other. A call that
     * returns `false` when it fails then types each object, string or `Map` beside the boolean as `T | null`.
     * `Gst.TagList.getString` returns `[boolean, string | null]`, because the string is `null` for a tag that the list
     * lacks. An array is empty instead.
     *
     * A virtual method or a callback then returns its numbers, booleans and enumeration values without `null`, which
     * its native caller refuses. `GLibUnix.openPipe` takes only the flags, and returns the descriptors of the pipe
     * after the boolean.
     *
     * Since 2.16, what a `GObject.Value` holds replaces the value object, typed `unknown`, in an array or a `Map` that
     * a call returns, as `Gda.DataProxy.getValues` does, and wherever a property is read: `value` of a
     * `Gtk.DropTarget` is then the dropped content in `onNotifyValue`, `useProperty` and `GObject.getProperty` too. A
     * function that needs an initialized `GObject.Value` to write to takes it as an argument, so
     * `Gcr.CertificateField.getValue(value)` fills `value` and returns a boolean.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * @defaultValue `false`: the types follow the GIR annotations, which leave out the `null` of a failed call and let
     * a virtual method return `null` for a number, and `GLibUnix.openPipe` writes the descriptors to the `Int32Array`
     * passed as its first argument, unless `v3UseGlitter` is on. Arrays, `Map`s and notified properties hold
     * `GObject.Value` objects, and `Gcr.CertificateField.getValue` always fails.
     */
    v3ExactOutputTypes?: boolean | undefined;
    /**
     * Whether the `path` of the `TypedSettingsSchema` of `@gtkx/react` is optional. A component that types a prop with
     * it then also takes the import of a relocatable schema without `at(path)`, and its `useSetting` and
     * `useBindSetting` calls use the nearest `SettingsProvider` for the schema's id, whatever its path.
     *
     * Code that reads the `path` of such a schema, or passes the schema to `SettingsProvider`, `readSetting` or
     * `writeSetting`, must then ask for it, as in `TypedSettingsSchema<Values> & Pick<SettingsSchema, "path">`.
     *
     * The flag changes only types. It changes the generated bindings, so projects that share them, such as the apps of
     * a pnpm workspace, must set it alike.
     *
     * @defaultValue `false`: the `path` is required, so a relocatable schema is given through its import's `at(path)`
     */
    v3OptionalSchemaPath?: boolean | undefined;
    /**
     * Whether `@gtkx/components` takes the type of a collection's ids from its items alone. An id that no item has, such
     * as a misspelled `selectedId` of a `DropDown` or `ComboRow`, or one in the `selectedIds` or `expandedIds` of a
     * list, then does not compile where the ids of the items have a literal type, as in
     * `ListItem<string, "light" | "dark">[]`. Items whose ids are any `string` still take any `string`.
     *
     * The ids of items written in the JSX have literal types, so state that holds one of them must have the type of
     * those ids, as in `useState<"light" | "dark">("light")`.
     *
     * The flag changes only types. It changes the generated bindings, so projects that share them, such as the apps of
     * a pnpm workspace, must set it alike.
     *
     * @defaultValue `false`: the ids in these props widen the type of the items' ids, so a misspelled one compiles and
     * matches no item
     */
    v3ExactItemIds?: boolean | undefined;
    /**
     * Whether the types refuse what GTKX cannot use in props, signal names and bound settings:
     *
     * - A prop that only refers to a widget shown elsewhere, such as `mnemonicWidget` on a `GtkLabel`, takes the widget
     *   and no element, which would build one that is shown nowhere.
     * - A slot beside `children`, such as `start` on an `AdwHeaderBar`, takes elements, arrays of them and empty values,
     *   but no text or number. Type a prop that a component passes on to a slot as the slot, as in
     *   `AdwHeaderBarProps["start"]`, because a `ReactNode` can be text.
     * - An `on…` handler receives a record that its library owns as a `ReadonlyView`, as a handler given to `connect`
     *   does.
     * - A prop that holds a hash table, such as `data` on an `NMSettingVpn`, takes a `Map` instead of a `Record`, and an
     *   `on…` handler receives one.
     * - The `drawFunc` of an element of a registered `Gtk.DrawingArea` subclass receives the subclass.
     * - A signal name after `notify::` must be a property that the object's type declares. Narrow the object to the class
     *   that has the property, or mark the name with `GObject.undeclared`, as the body of a class must for the properties
     *   that `registerClass` installs on it.
     * - The hooks of an `ElementBehavior` receive no element in a prop other than `children`. A prop that takes only an
     *   element holds the object built from it, typed `GObject.Object`.
     * - `useBindSetting` takes no number key for an enum property. Declare the key with the enum.
     * - The `rowProps` of the list components return no `focusable`, `activatable` or `selectable`. Return `isFocusable`,
     *   `isActivatable` or `isSelectable`.
     * - A `GtkPopover` takes no `layoutManager`, which GTK does not support on it
     *   (https://github.com/gtkx-org/gtkx/issues/3246). Set the prop on a widget inside the popover. This is the one
     *   case that throws at run time too.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * @defaultValue `false`: the types accept all of these. The widget is shown nowhere, the text is dropped, writing to
     * the record throws, so does a `Record` in a prop that holds a hash table, `drawFunc` receives a `Gtk.DrawingArea`,
     * the handler of the misspelled name never runs, a behavior's hook receives an object typed as an element, binding
     * the key throws, the rows ignore the three names, and GTKX logs a warning in development for a popover's
     * `layoutManager`
     */
    v3ExactPropTypes?: boolean | undefined;
    /**
     * Whether a string from a native library that is not valid UTF-8 throws where JavaScript reads it, as in GJS: from
     * the call that returns it, a property or field that holds it, or before a callback or signal handler that takes
     * it runs. The usual source is the path of a file whose name is in another encoding, such as
     * `Gio.File.getPath()` for a file named in Latin-1. `Gio.File.getUri()` identifies such a file, and
     * `Gio.File.getParseName()` names it for display.
     *
     * @defaultValue `false`: the string reads with U+FFFD in place of its invalid bytes, and GTKX logs a warning in
     * development
     */
    v3InvalidTextErrors?: boolean | undefined;
    /**
     * Whether one method that returns a promise implements an asynchronous virtual method, as
     * `vfuncAcquireAsync(signal)` does for a `Gio.Permission`, and `super.vfuncAcquireAsync(signal)` returns a promise.
     * The signal aborts when the caller cancels the operation, and a rejection is the operation's error. The method that
     * finishes the operation, such as `vfuncAcquireFinish`, is then no longer a virtual method, and a class that
     * defines one fails to register.
     *
     * A subclass of `Gio.InputStream` serves data with `vfuncReadAsync`, which resolves with at most `count` bytes, and
     * with an empty `Uint8Array` at the end. It must implement `vfuncSkip` too. Such a stream has no synchronous
     * `read()`, so `vfuncSkip` can throw `Gio.IOErrorEnum.NOT_SUPPORTED`.
     *
     * A subclass of `Gdk.ContentProvider` must close the stream that `vfuncWriteMimeTypeAsync` receives once it has
     * written the data. The app that reads the data waits until then.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * @defaultValue `false`: the method takes a `Gio.Cancellable` and a `Gio.AsyncReadyCallback`, completes a
     * `Gio.Task`, and a second method returns the task's result
     */
    v3AsyncVfuncs?: boolean | undefined;
    /**
     * Whether handlers have the types of the arguments they receive:
     *
     * - A signal declared with `withSignals` or the `signals` option of `registerClass` takes its types from
     *   `paramTypes`, in `connect`, `useSignal`, `emit` and the `on…` prop of the class's element, which also passes the
     *   element's object. `GObject.TYPE_INT` stands for a `number`, and a class or an enumeration for its own values.
     *   For an argument that can be `null`, or a GType that has no type, say what it holds, as in
     *   `GObject.TYPE_STRING as TypedGType<string | null>` with the `TypedGType` of `@gtkx/runtime`.
     * - The functions given to `Gio.busOwnName`, `Gio.busWatchName`, `Gio.DBusConnection.registerObject` and
     *   `Gio.Settings.bindWithMapping` have typed parameters. The connection is `null` for a name that is lost or
     *   vanishes with it.
     *
     * The flag changes only types. It changes the generated bindings, so projects that share them, such as the apps of
     * a pnpm workspace, must set it alike.
     *
     * @defaultValue `false`: the parameters of these handlers are `never` unless you annotate them, which nothing
     * checks, and `emit` takes any arguments for a declared signal
     */
    v3ExactHandlerTypes?: boolean | undefined;
    /**
     * Whether an element throws when it constructs an object that has an effect only when its library creates it, such
     * as `GtkTooltip`, `GtkListItem`, `GVolumeMonitor`, `GtkSourceHover` or `WebKitDownload`. The generated bindings
     * then have no JSX element for these types. Use the object that the library provides instead, such as the one
     * `getHover()` returns on the ref of a `GtkSourceView`. The error says where each comes from.
     *
     * An element that configures the object its parent creates, such as `GtkSourceAnnotations` in the `annotations` prop
     * of a `GtkSourceView`, keeps working there and stays in the bindings.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * @defaultValue `false`: the element constructs an object that has no effect, and GTKX logs a warning in development
     */
    v3ProvidedObjectErrors?: boolean | undefined;
    /**
     * Whether the symbols of the libraries that GTKX opens stay hidden from the other native code of the process, as
     * `RTLD_LOCAL` of `dlopen` hides them. Without the flag, a native addon that contains its own copy of such a
     * library, as `sharp` contains GLib and libvips, calls the system's copy for part of its work. This can end the app
     * with a segmentation fault or an abort at the first use of the addon.
     *
     * With the flag, a `.ui` file can name no C function: `Gtk.Builder` throws for `handler="gtk_window_destroy"`,
     * `function="g_strdup"` and `type-func="adw_bin_get_type"`. Connect the signal and compute the value in JavaScript,
     * and leave out `type-func`. A `.ui` file can use the types of a library once the app imports its bindings, as in
     * `import "@gtkx/gi/gtksource"`.
     *
     * In an app that lists `Gtk4LayerShell-1.0`, the symbols of gtk4-layer-shell, GTK and GLib stay visible, because
     * gtk4-layer-shell replaces functions that GTK calls.
     *
     * Since 2.15.
     *
     * @defaultValue `false`: these symbols are visible to the whole process
     */
    v3LocalSymbols?: boolean | undefined;
    /**
     * Whether the paths in `deploy.flatpak.modules` start at the project root, as in
     * `sources: [{ type: "patch", path: "vendor/fix.patch" }]`: the `path` and `paths` of a source, and the name of a
     * file that lists a module or sources. The paths in the file of a module start at the folder of that file, and
     * those in a file of sources start where the paths of their module do.
     *
     * `gtkx deploy` writes the contents of such a file into the manifest. In source mode, it copies the files that the
     * modules use to `modules` beside the manifest, to be published with it, and refuses one outside the project.
     *
     * Since 2.15.
     *
     * @defaultValue `false`: the paths start at the folder of the generated manifest, which each deployment replaces,
     * and `gtkx deploy` logs a warning about them
     */
    v3ProjectModulePaths?: boolean | undefined;
    /**
     * Whether the sidebar button in the default header of a drawer navigator of `@gtkx/navigation` is a
     * `GtkToggleButton` that is pressed while the sidebar shows, so that a screen reader says whether the sidebar is
     * open. The button's accessible role is then `TOGGLE_BUTTON` instead of `BUTTON`. Change the tests that find it by
     * its role.
     *
     * Since 2.15.
     *
     * @defaultValue `false`: the button is a `GtkButton` without a state, and GTKX logs a warning in development
     */
    v3DrawerToggleButton?: boolean | undefined;
    /**
     * Whether the keyboard reaches the headers of a `ColumnView` from `@gtkx/components`. Tab and Shift+Tab, or Up from
     * the first row, move the focus to the headers that can sort or have a menu, and Left and Right move it between them.
     * Enter and Space sort by the column, the Menu key and Shift+F10 open its `headerMenu`, and Down returns to the rows.
     * The arrow keys and Enter also work in a header menu that a right-click opened.
     *
     * Tab then stops at the headers before the rows, so change the tests that count its steps. `userEvent.tab` stops at
     * them only under `future.v3RealKeyEvents`. `grabFocus()` on the view still focuses a row. GTKX opens the menu of a
     * header itself, so `getHeaderMenu()` of the `Gtk.ColumnViewColumn` returns `null`.
     *
     * A view with `hasUnfocusableHeaders` keeps its headers out of the focus.
     *
     * Since 2.15.
     *
     * @defaultValue `false`: the headers never take the keyboard focus, and only a pointer sorts by a column or opens its
     * menu
     */
    v3FocusableColumnHeaders?: boolean | undefined;
    /**
     * Whether `waitForElementToBeRemoved` of `@gtkx/testing` rejects for a window that has already closed when it is
     * called, and for a dialog that has already closed in a window of its own, as it does for every other widget that
     * is already gone. Start the wait before the window closes, or assert `not.toBeRooted()` after it has closed.
     *
     * Since 2.15.
     *
     * @defaultValue `false`: the call resolves for such a window or dialog
     */
    v3ClosedWindowErrors?: boolean | undefined;
    /**
     * Whether the helpers of `@gtkx/testing` that press, such as `userEvent.click`, `pointer`, `longPress` and `drag`,
     * reject at a point that the widget does not take, where a user presses what is behind the widget. A widget does
     * not take a point that its `contains` refuses, such as the hole of a ring or the corner that a border radius cuts
     * off, or one outside its bounds. The error names the widget that a pointer lands on there. Pass another point to
     * press a widget that does not take its middle, or to `drag` one that does not take its top-left corner. A widget
     * that is covered, scrolled out of view or without a size takes the press as before, and `hover` and `scroll` take
     * any point. The pointer tools of the MCP server that `gtkx dev` runs follow the app's flag.
     *
     * Since 2.15.
     *
     * @defaultValue `false`: the widget takes a press at any point
     */
    v3MissedPressErrors?: boolean | undefined;
    /**
     * Whether a window that is open becomes active when a test acts in it or the app presents it, as on a user's
     * desktop. The helpers of `@gtkx/testing` that press, send keys or edit text activate the window of their widget
     * first, and `present()` activates the window it is called on. `isActive()` and `toHaveFocus()` then report it, and
     * `userEvent.keyboard` without a widget sends its keys there. Helpers wait for the activation, so a test only has
     * to wait for `isActive()` itself after it calls `present()`. `hover`, `scroll`, `slide` and the selection helpers
     * activate no window. The flag works on the headless display that `@gtkx/vitest` and `gtkx dev --headless` start,
     * and the tools of the MCP server that `gtkx dev` runs follow the app's flag.
     *
     * Since 2.15.
     *
     * @defaultValue `false`: the window that was active stays active, and keys sent without a widget go there
     */
    v3WindowActivation?: boolean | undefined;
    /**
     * Whether the types require a subclass to implement the virtual functions that the library calls without checking
     * that they exist: `vfuncCloseFn` of `Gio.FileEnumerator`, `vfuncCancel` of `Gio.FileMonitor`, `vfuncGetNItems` and
     * `vfuncIsMutable` of `Gio.MenuModel`, and `vfuncWriteFn` of `Gio.OutputStream`. They are then `abstract`, so
     * TypeScript refuses a class that lacks one and a call to one through `super`. A stream that writes only
     * asynchronously implements `vfuncWriteFn` too, and throws from it. A subclass of a class that has these functions,
     * such as `Gio.Menu` or `Gio.FileOutputStream`, still inherits them.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * Since 2.16.
     *
     * @defaultValue `false`: the types accept a class without these functions, and the process ends when the library
     * calls the missing one
     */
    v3RequiredVfuncs?: boolean | undefined;
    /**
     * Whether a search that `forwardAsync` or `backwardAsync` of a `GtkSource.SearchContext` started without a
     * cancellable rejects with `Gio.IOErrorEnum.CANCELLED` when another search of the same context, a change of its
     * settings or an edit of the buffer cancels it. Catch the error where a newer search replaces an older one, as in a
     * find bar that searches on each key press.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * Since 2.18.
     *
     * @defaultValue `false`: the promise of such a search never settles, and it keeps Node.js running. Pass an
     * `AbortSignal` to have it reject
     */
    v3CancelledSearchErrors?: boolean | undefined;
    /**
     * Whether the promise of a function registered with `Gdk.contentRegisterSerializer` or
     * `Gdk.contentRegisterDeserializer` ends the copy or paste. The function is then typed to return a promise, as an
     * `async` function does. When the promise resolves, the operation succeeds, and a rejection is its error.
     *
     * Remove the calls to `returnSuccess()` and `returnError()` from these functions: throw the error instead. A
     * deserializer still stores its object with `setValue()`.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * Since 2.18.
     *
     * @defaultValue `false`: the function must call `returnSuccess()` or `returnError()` itself. Without the call, the
     * copy or paste never finishes, and an `async` function that throws ends the app
     */
    v3AsyncSerializers?: boolean | undefined;
    /**
     * Whether the types require the properties that the constructors of GtkSourceView classes throw a `TypeError`
     * without, also as props of their elements: `category` of `GtkSource.Mark`, `buffer` of `GtkSource.Region` and
     * `GtkSource.SearchContext`, and `buffer` and `file` of `GtkSource.FileLoader` and `GtkSource.FileSaver`.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * Since 2.18.
     *
     * @defaultValue `false`: the types accept a call without these properties, and the constructor throws
     */
    v3RequiredConstructProps?: boolean | undefined;
    /**
     * Whether type errors, editors and the declarations of a library show enumerations under their public names, such
     * as `Gtk.Orientation` instead of `Gtk.$Orientation`. A type inferred from a member of a flags type that has no
     * member for 0, such as `Gtk.ApplicationInhibitFlags`, keeps the private name.
     *
     * TypeScript then knows the value of each member in an enumeration of your own, such as
     * `enum Direction { Row = Gtk.Orientation.HORIZONTAL }`. It refuses a number that none of its members has, and with
     * `isolatedDeclarations` it refuses to export such an enumeration. Write the numbers there instead.
     *
     * The flag changes the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must
     * set it alike.
     *
     * Since 2.20.
     *
     * @defaultValue `false`: they show the private names, such as `Gtk.$Orientation`
     */
    v3PublicEnumNames?: boolean | undefined;
    /**
     * Whether the page elements `GtkStackPage`, `AdwViewStackPage`, `AdwTabPage`, `GtkNotebookPage` and
     * `GtkAssistantPage` keep their content in an `AdwBin` of their own. The page and its tab then stay when the
     * content changes its outermost widget, as when a spinner gives way to loaded content, and a page has its tab also
     * while its content is missing or hidden.
     *
     * The native page holds the container. `getVisibleChild()` of a stack, `getChild()` of a page and `getNthPage()` of
     * a notebook or an assistant return the container, whose `getChild()` returns the content. Handlers such as
     * `onSwitchPage` and `onPrepare` receive it too. A method that takes the child of a page, such as `getPage()`, and
     * the `visibleChild` prop take the container. To take a page away from the user, pass `visible={false}` to the page
     * instead of its content. In CSS, a child selector such as `stack > label` no longer matches the content.
     *
     * Since 2.20.
     *
     * @defaultValue `false`: the page holds the content itself. It is added anew, with its tab, when the outermost
     * widget of its content changes, and it does not exist while it has no content
     */
    v3PageContainers?: boolean | undefined;
};

type McpSettings = {
    tools: string[];
    isReadOnly: boolean;
};

/** Configuration reduced to the values the app runtime and the build need, with paths already resolved. */
type ResolvedConfig = {
    /** The GApplication identifier the app registers under. */
    applicationId: string;
    /** The gettext domain: the one the project's `package.json` declares, or the `applicationId` production builds use. */
    translationDomain: string;
    /** React Compiler options for the build, or `null` when the compiler is disabled. */
    reactCompiler: ResolvedReactCompilerOptions | null;
    /**
     * Signal names, keyed by GLib type name, that stay suppressed while a React commit writes to a widget.
     * `notify` stays suppressed only for the property being written.
     */
    userEventSignals: Record<string, string[]>;
    /** The `future` flags, each resolved to whether it is on. */
    future: {
        v3ControlledRestore: boolean;
        v3SettingWriteErrors: boolean;
        v3ToastShowErrors: boolean;
        v3StyleManagerElementErrors: boolean;
        v3ChildPlacementErrors: boolean;
        v3CollectWrappers: boolean;
        v3UntouchedEnvironment: boolean;
        v3PointerCrossings: boolean;
        v3RealKeyEvents: boolean;
        v3SpokenNames: boolean;
        v3AccessibleTreeAttributes: boolean;
        v3SignalHandlerArguments: boolean;
        v3InterfaceMethodPrecedence: boolean;
        v3NullArrayReturns: boolean;
        v3NullableGetters: boolean;
        v3UseGlitter: boolean;
        v3KeptSplitViewContent: boolean;
        v3WiderPropTypes: boolean;
        v3NullableReturns: boolean;
        v3KeptExpandedIds: boolean;
        v3ExactNavigationTypes: boolean;
        v3TypedFormChoices: boolean;
        v3ClosedReplyDescriptors: boolean;
        v3IgnoredViteConfig: boolean;
        v3ExactOutputTypes: boolean;
        v3OptionalSchemaPath: boolean;
        v3ExactItemIds: boolean;
        v3ExactPropTypes: boolean;
        v3InvalidTextErrors: boolean;
        v3AsyncVfuncs: boolean;
        v3ExactHandlerTypes: boolean;
        v3ProvidedObjectErrors: boolean;
        v3LocalSymbols: boolean;
        v3ProjectModulePaths: boolean;
        v3DrawerToggleButton: boolean;
        v3FocusableColumnHeaders: boolean;
        v3ClosedWindowErrors: boolean;
        v3MissedPressErrors: boolean;
        v3WindowActivation: boolean;
        v3RequiredVfuncs: boolean;
        v3CancelledSearchErrors: boolean;
        v3AsyncSerializers: boolean;
        v3RequiredConstructProps: boolean;
        v3PublicEnumNames: boolean;
        v3PageContainers: boolean;
    };
    /** Path of the module exporting per-element configs, or `null` when none is configured. */
    elements: string | null;
    /**
     * The component that each type in `elements.config` names, keyed by GLib type name, and whether subtypes inherit it:
     * they do unless `props.composition` is `factory`. The renderer wraps the type's elements in it.
     */
    elementComponents: Record<string, ModuleExport & { isInherited: boolean }>;
    /** GLib type names of the elements marked `isLazy`, whose GObject their parent container creates. */
    lazyElements: string[];
    /**
     * The props that `props.constructOnly` in `elements.config` lists, keyed by GLib type name, for each type that
     * lists them. The renderer treats them as construct-only, together with a built-in type's own.
     */
    constructOnlyProps: Record<string, string[]>;
    /**
     * The controlled props that `controlledProps` in `elements.config` declares, keyed by GLib type name, for each type
     * that declares them. The renderer adds them to the built-in ones.
     */
    controlledProps: Record<string, Record<string, ControlledProp>>;
};

const APPLICATION_ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z_][A-Za-z0-9_-]*)+$/;
const APPLICATION_ID_MAX_LENGTH = 255;
const LIBRARY_APPLICATION_ID = "org.gtkx.Library";
const IMPLICIT_LIBRARIES: Set<string> = new Set(["Adw-1", "Gtk-4.0"]);
const COMPILATION_MODES = ["infer", "syntax", "annotation", "all"] as const;
const PANIC_THRESHOLDS = ["none", "critical_errors", "all_errors"] as const;
const REACT_COMPILER_TARGET = "19";

const librarySchema = girLibrary('must be of the form "Name-Version", such as "Adw-1"').refine(
    (library) => !IMPLICIT_LIBRARIES.has(library),
    { error: "is bound implicitly; remove it" },
);

const librariesSchema = z
    .array(librarySchema, { error: "must be a non-empty string array or omitted" })
    .min(1, { error: "must be a non-empty string array or omitted" });

const isValidApplicationId = (applicationId: string): boolean =>
    applicationId.length <= APPLICATION_ID_MAX_LENGTH && APPLICATION_ID_PATTERN.test(applicationId);

const applicationIdSchema = z
    .string({
        error: (issue) =>
            issue.input === undefined
                ? 'is required to run or deploy an application, such as "org.example.MyApp"'
                : "must satisfy g_application_id_is_valid",
    })
    .refine(isValidApplicationId, {
        error: 'must satisfy g_application_id_is_valid, such as "org.example.MyApp"',
    });

const reactCompilerOptionsSchema = z.strictObject({
    compilationMode: z.enum(COMPILATION_MODES).optional(),
    panicThreshold: z.enum(PANIC_THRESHOLDS).optional(),
}) satisfies z.ZodType<ReactCompilerOptions>;

const reactCompilerSchema = z.union([z.boolean(), reactCompilerOptionsSchema]);

const userEventSignalsSchema = z.record(
    z.string(),
    z.array(
        z.string({ error: "must be a non-empty signal name" }).min(1, { error: "must be a non-empty signal name" }),
        {
            error: "must be an array of signal names",
        },
    ),
    { error: "must be a record of GLib type names to signal name arrays" },
);

const moduleExportSchema = z.strictObject(
    {
        module: z.string({ error: "must be a module specifier" }).min(1, { error: "must be a module specifier" }),
        export: z.string({ error: "must be an export name" }).min(1, { error: "must be an export name" }),
    },
    { error: "must be a { module, export } object" },
) satisfies z.ZodType<ModuleExport>;

const elementPropsSchema = moduleExportSchema.extend({
    composition: z.enum(["factory", "intersection"]).optional(),
    constructOnly: z.array(z.string()).optional(),
}) satisfies z.ZodType<ElementPropsExport>;

const controlledPropSchema = z.strictObject(
    {
        signal: text("must be a non-empty signal name"),
        reportedBy: textList("signal name", "must be an array of signal names").optional(),
        enabledBy: z
            .union([text("must be a non-empty prop name"), textList("prop name", "must be an array of prop names")], {
                error: "must be a prop name or an array of prop names",
            })
            .optional(),
        range: z
            .tuple(
                [
                    text("must be a non-empty prop name"),
                    text("must be a non-empty prop name"),
                    text("must be a non-empty prop name").optional(),
                ],
                { error: "must be a [min, max] pair of prop names, or a [min, max, length] triple" },
            )
            .optional(),
        namesChild: z.boolean({ error: "must be a boolean" }).optional(),
        positionIn: text("must be a non-empty property name").optional(),
        refusedSignal: text("must be a non-empty signal name").optional(),
        refusedUnless: text("must be a non-empty prop name").optional(),
        isAnchored: z.boolean({ error: "must be a boolean" }).optional(),
    },
    { error: "must be a { signal } object" },
) satisfies z.ZodType<ControlledProp>;

const elementConfigSchema = z.strictObject({
    component: moduleExportSchema.optional(),
    props: elementPropsSchema.optional(),
    isLazy: z.boolean({ error: "must be a boolean" }).optional(),
    acceptedChildTypes: z.array(z.string()).optional(),
    omittedProps: z
        .array(
            z.string({ error: "must be a non-empty property name" }).min(1, {
                error: "must be a non-empty property name",
            }),
            { error: "must be an array of property names" },
        )
        .optional(),
    controlledProps: z.record(z.string(), controlledPropSchema, { error: "must be a record of prop names" }).optional(),
}) satisfies z.ZodType<ElementConfigOptions>;

const elementsSchema = z.strictObject({
    behaviors: z
        .string({ error: "must be a path to a module exporting element behaviors" })
        .min(1, { error: "must be a path to a module exporting element behaviors" })
        .optional(),
    config: z.record(z.string(), elementConfigSchema).optional(),
}) satisfies z.ZodType<ElementsOptions>;

const agentsSchema = z.strictObject({
    rules: z.boolean({ error: "must be a boolean" }).optional(),
    reference: z.boolean({ error: "must be a boolean" }).optional(),
}) satisfies z.ZodType<AgentsOptions>;

const mcpSchema = z.strictObject({
    tools: z
        .array(z.string({ error: "must be a tool name pattern" }).min(1, { error: "must be a tool name pattern" }), {
            error: "must be an array of tool name patterns",
        })
        .optional(),
    readOnly: z.boolean({ error: "must be a boolean" }).optional(),
}) satisfies z.ZodType<McpOptions>;

const vitePluginSchema = z.custom<PluginOption>((plugin) => !plugin || typeof plugin === "object", {
    error: "must be a Vite plugin; call the function that creates it",
});

const viteSchema = z.strictObject({
    plugins: z.array(vitePluginSchema, { error: "must be an array of Vite plugins" }).optional(),
}) satisfies z.ZodType<ViteOptions>;

const futureSchema = z.strictObject({
    v3ControlledRestore: z.boolean({ error: "must be a boolean" }).optional(),
    v3SettingWriteErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3ToastShowErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3StyleManagerElementErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3ChildPlacementErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3CollectWrappers: z.boolean({ error: "must be a boolean" }).optional(),
    v3UntouchedEnvironment: z.boolean({ error: "must be a boolean" }).optional(),
    v3PointerCrossings: z.boolean({ error: "must be a boolean" }).optional(),
    v3RealKeyEvents: z.boolean({ error: "must be a boolean" }).optional(),
    v3SpokenNames: z.boolean({ error: "must be a boolean" }).optional(),
    v3AccessibleTreeAttributes: z.boolean({ error: "must be a boolean" }).optional(),
    v3SignalHandlerArguments: z.boolean({ error: "must be a boolean" }).optional(),
    v3InterfaceMethodPrecedence: z.boolean({ error: "must be a boolean" }).optional(),
    v3NullArrayReturns: z.boolean({ error: "must be a boolean" }).optional(),
    v3NullableGetters: z.boolean({ error: "must be a boolean" }).optional(),
    v3UseGlitter: z.boolean({ error: "must be a boolean" }).optional(),
    v3KeptSplitViewContent: z.boolean({ error: "must be a boolean" }).optional(),
    v3WiderPropTypes: z.boolean({ error: "must be a boolean" }).optional(),
    v3NullableReturns: z.boolean({ error: "must be a boolean" }).optional(),
    v3KeptExpandedIds: z.boolean({ error: "must be a boolean" }).optional(),
    v3ExactNavigationTypes: z.boolean({ error: "must be a boolean" }).optional(),
    v3TypedFormChoices: z.boolean({ error: "must be a boolean" }).optional(),
    v3ClosedReplyDescriptors: z.boolean({ error: "must be a boolean" }).optional(),
    v3IgnoredViteConfig: z.boolean({ error: "must be a boolean" }).optional(),
    v3ExactOutputTypes: z.boolean({ error: "must be a boolean" }).optional(),
    v3OptionalSchemaPath: z.boolean({ error: "must be a boolean" }).optional(),
    v3ExactItemIds: z.boolean({ error: "must be a boolean" }).optional(),
    v3ExactPropTypes: z.boolean({ error: "must be a boolean" }).optional(),
    v3InvalidTextErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3AsyncVfuncs: z.boolean({ error: "must be a boolean" }).optional(),
    v3ExactHandlerTypes: z.boolean({ error: "must be a boolean" }).optional(),
    v3ProvidedObjectErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3LocalSymbols: z.boolean({ error: "must be a boolean" }).optional(),
    v3ProjectModulePaths: z.boolean({ error: "must be a boolean" }).optional(),
    v3DrawerToggleButton: z.boolean({ error: "must be a boolean" }).optional(),
    v3FocusableColumnHeaders: z.boolean({ error: "must be a boolean" }).optional(),
    v3ClosedWindowErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3MissedPressErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3WindowActivation: z.boolean({ error: "must be a boolean" }).optional(),
    v3RequiredVfuncs: z.boolean({ error: "must be a boolean" }).optional(),
    v3CancelledSearchErrors: z.boolean({ error: "must be a boolean" }).optional(),
    v3AsyncSerializers: z.boolean({ error: "must be a boolean" }).optional(),
    v3RequiredConstructProps: z.boolean({ error: "must be a boolean" }).optional(),
    v3PublicEnumNames: z.boolean({ error: "must be a boolean" }).optional(),
    v3PageContainers: z.boolean({ error: "must be a boolean" }).optional(),
}) satisfies z.ZodType<FutureOptions>;

const FUTURE_FLAGS: readonly (keyof FutureOptions)[] = futureSchema.keyof().options;

const graduatedFutureSchema = futureSchema.extend({
    v2ByteArrays: z.literal(true, { error: "can only be true; remove the flag" }).optional(),
    v2ValueReturns: z.literal(true, { error: "can only be true; remove the flag" }).optional(),
    v2FinishResults: z.literal(true, { error: "can only be true; remove the flag" }).optional(),
    v2InoutReturns: z.literal(true, { error: "can only be true; remove the flag" }).optional(),
    v2ResourceImports: z.literal(true, { error: "can only be true; remove the flag" }).optional(),
    v2DefaultLibraries: z.literal(true, { error: "can only be true; remove the flag" }).optional(),
    v2TreeShaking: z.literal(true, { error: "can only be true; remove the flag" }).optional(),
});

const deprecationsSchema = z.strictObject({
    silence: z
        .array(z.never({ error: "does not name a current deprecation" }), {
            error: "must be an array of current deprecation ids",
        })
        .optional(),
}) satisfies z.ZodType<DeprecationsOptions>;

const configSchema = z.strictObject({
    libraries: librariesSchema.optional(),
    girPath: z.array(z.string(), { error: "must be an array of strings if provided" }).optional(),
    glitter: z.boolean({ error: "must be a boolean" }).optional(),
    settingsSchemas: textList("schema id", "must be an array of schema ids if provided").optional(),
    applicationId: applicationIdSchema.optional(),
    reactCompiler: reactCompilerSchema.optional(),
    sourceMaps: z.boolean({ error: "must be a boolean" }).optional(),
    vite: viteSchema.optional(),
    codegen: z.boolean({ error: "must be a boolean" }).optional(),
    updateNotifier: z.boolean({ error: "must be a boolean" }).optional(),
    userEventSignals: userEventSignalsSchema.optional(),
    elements: elementsSchema.optional(),
    applicationIcon: text("must be a path to an icon theme directory or a single icon file").optional(),
    deploy: deploySchema.optional(),
    agents: agentsSchema.optional(),
    mcp: mcpSchema.optional(),
    deprecations: deprecationsSchema.optional(),
    future: futureSchema.optional(),
}) satisfies z.ZodType<Config>;

/**
 * Returns the given configuration unchanged, typed as {@link ConfigInput}, so `gtkx.config.ts` gets
 * autocompletion and type checking.
 */
const defineConfig: (input: ConfigInput) => ConfigInput = createDefineConfig<Config>();

const validationSchema = configSchema.extend({
    applicationId: applicationIdSchema,
    future: graduatedFutureSchema.optional(),
});

const resolveReactCompilerOptions = (setting: Config["reactCompiler"]): ResolvedReactCompilerOptions | null => {
    if (setting === false) {
        return null;
    }

    const overrides = setting === undefined || setting === true ? {} : setting;

    return {
        ...(overrides.compilationMode !== undefined && { compilationMode: overrides.compilationMode }),
        ...(overrides.panicThreshold !== undefined && { panicThreshold: overrides.panicThreshold }),
        target: REACT_COMPILER_TARGET,
    };
};

const validateConfig: (config: unknown, configFile?: string) => asserts config is ApplicationConfig = (
    config,
    configFile,
) => {
    const result = validationSchema.safeParse(config);

    if (!result.success) {
        throw configError(result.error, configFile);
    }
};

const graduatedFutureKeys = (config: unknown): string[] => {
    if (!isRecord(config) || !isRecord(config.future)) {
        return [];
    }

    return Object.keys(config.future)
        .filter((key) => !Object.hasOwn(futureSchema.shape, key))
        .toSorted((first, second) => first.localeCompare(second));
};

/**
 * Deep-merges a configuration over a base. `override` wins over `base` on conflicting scalar and object keys, while
 * arrays are concatenated with the `override` entries first. `$development` and `$production` blocks merge with each
 * other in the same way, so a setting in a block of `base` still wins over a top-level one of `override` in that mode.
 */
const mergeConfig = (base: ConfigInput, override: ConfigInput): ConfigInput => defu(override, base);

const resolveElementsModule = (behaviors: string | undefined, root: string | undefined): string | null => {
    if (behaviors === undefined) {
        return null;
    }

    return root === undefined ? behaviors : resolve(root, behaviors);
};

const resolveLazyElements = (elements: Config["elements"]): string[] =>
    Object.entries(elements?.config ?? {})
        .filter(([, entry]) => entry.isLazy === true)
        .map(([type]) => type);

const elementEntryValues = <T>(
    elements: Config["elements"],
    pick: (entry: ElementConfigOptions) => T | undefined,
): Record<string, T> =>
    Object.fromEntries(
        Object.entries(elements?.config ?? {}).flatMap(([type, entry]) => {
            const value = pick(entry);

            return value === undefined ? [] : [[type, value] as const];
        }),
    );

const resolveModuleSpecifier = <T extends { module: string }>(reference: T, root: string): T =>
    reference.module.startsWith("./") || reference.module.startsWith("../")
        ? { ...reference, module: resolve(root, reference.module) }
        : reference;

const resolveElementComponents = (elements: Config["elements"], root: string): Record<string, ModuleExport> =>
    elementEntryValues(elements, (entry) => entry.component && resolveModuleSpecifier(entry.component, root));

const resolveAppComponents = (
    elements: Config["elements"],
    root: string | undefined,
): Record<string, ModuleExport & { isInherited: boolean }> =>
    elementEntryValues(
        elements,
        ({ component, props }) =>
            component && {
                ...(root === undefined ? component : resolveModuleSpecifier(component, root)),
                isInherited: props?.composition !== "factory",
            },
    );

const resolveElementProps = (elements: Config["elements"], root: string): Record<string, ElementPropsExport> =>
    elementEntryValues(elements, (entry) => entry.props && resolveModuleSpecifier(entry.props, root));

const resolveAcceptedChildTypes = (elements: Config["elements"]): Record<string, string[]> =>
    elementEntryValues(elements, (entry) => entry.acceptedChildTypes);

const resolveOmittedProps = (elements: Config["elements"]): Record<string, string[]> =>
    elementEntryValues(elements, (entry) => entry.omittedProps);

const resolveConstructOnlyProps = (elements: Config["elements"]): Record<string, string[]> =>
    elementEntryValues(elements, ({ props }) => props?.constructOnly);

const resolveControlledProps = (elements: Config["elements"]): Record<string, Record<string, ControlledProp>> =>
    elementEntryValues(elements, (entry) => entry.controlledProps);

const isAgentRulesEnabled = (config: Config, isApplication: boolean): boolean => config.agents?.rules ?? isApplication;

const isAgentReferenceEnabled = (config: Config, isApplication: boolean): boolean =>
    config.agents?.reference ?? isApplication;

const isGlitterEnabled = ({ glitter, future }: Pick<Config, "future" | "glitter">): boolean =>
    glitter ?? future?.v3UseGlitter === true;

const resolveFuture = (config: Pick<Config, "future" | "glitter">): FutureOptions => ({
    ...config.future,
    v3UseGlitter: isGlitterEnabled(config),
});

const resolveFutureFlags = (config: Config): ResolvedConfig["future"] => ({
    v3ControlledRestore: config.future?.v3ControlledRestore === true,
    v3SettingWriteErrors: config.future?.v3SettingWriteErrors === true,
    v3ToastShowErrors: config.future?.v3ToastShowErrors === true,
    v3StyleManagerElementErrors: config.future?.v3StyleManagerElementErrors === true,
    v3ChildPlacementErrors: config.future?.v3ChildPlacementErrors === true,
    v3CollectWrappers: config.future?.v3CollectWrappers === true,
    v3UntouchedEnvironment: config.future?.v3UntouchedEnvironment === true,
    v3PointerCrossings: config.future?.v3PointerCrossings === true,
    v3RealKeyEvents: config.future?.v3RealKeyEvents === true,
    v3SpokenNames: config.future?.v3SpokenNames === true,
    v3AccessibleTreeAttributes: config.future?.v3AccessibleTreeAttributes === true,
    v3SignalHandlerArguments: config.future?.v3SignalHandlerArguments === true,
    v3InterfaceMethodPrecedence: config.future?.v3InterfaceMethodPrecedence === true,
    v3NullArrayReturns: config.future?.v3NullArrayReturns === true,
    v3NullableGetters: config.future?.v3NullableGetters === true,
    v3UseGlitter: isGlitterEnabled(config),
    v3KeptSplitViewContent: config.future?.v3KeptSplitViewContent === true,
    v3WiderPropTypes: config.future?.v3WiderPropTypes === true,
    v3NullableReturns: config.future?.v3NullableReturns === true,
    v3KeptExpandedIds: config.future?.v3KeptExpandedIds === true,
    v3ExactNavigationTypes: config.future?.v3ExactNavigationTypes === true,
    v3TypedFormChoices: config.future?.v3TypedFormChoices === true,
    v3ClosedReplyDescriptors: config.future?.v3ClosedReplyDescriptors === true,
    v3IgnoredViteConfig: config.future?.v3IgnoredViteConfig === true,
    v3ExactOutputTypes: config.future?.v3ExactOutputTypes === true,
    v3OptionalSchemaPath: config.future?.v3OptionalSchemaPath === true,
    v3ExactItemIds: config.future?.v3ExactItemIds === true,
    v3ExactPropTypes: config.future?.v3ExactPropTypes === true,
    v3InvalidTextErrors: config.future?.v3InvalidTextErrors === true,
    v3AsyncVfuncs: config.future?.v3AsyncVfuncs === true,
    v3ExactHandlerTypes: config.future?.v3ExactHandlerTypes === true,
    v3ProvidedObjectErrors: config.future?.v3ProvidedObjectErrors === true,
    v3LocalSymbols: config.future?.v3LocalSymbols === true,
    v3ProjectModulePaths: config.future?.v3ProjectModulePaths === true,
    v3DrawerToggleButton: config.future?.v3DrawerToggleButton === true,
    v3FocusableColumnHeaders: config.future?.v3FocusableColumnHeaders === true,
    v3ClosedWindowErrors: config.future?.v3ClosedWindowErrors === true,
    v3MissedPressErrors: config.future?.v3MissedPressErrors === true,
    v3WindowActivation: config.future?.v3WindowActivation === true,
    v3RequiredVfuncs: config.future?.v3RequiredVfuncs === true,
    v3CancelledSearchErrors: config.future?.v3CancelledSearchErrors === true,
    v3AsyncSerializers: config.future?.v3AsyncSerializers === true,
    v3RequiredConstructProps: config.future?.v3RequiredConstructProps === true,
    v3PublicEnumNames: config.future?.v3PublicEnumNames === true,
    v3PageContainers: config.future?.v3PageContainers === true,
});

const resolveMcpSettings = (config: Config): McpSettings => ({
    tools: config.mcp?.tools ?? [],
    isReadOnly: config.mcp?.readOnly === true,
});

const resolveConfig = (config: ApplicationConfig, translationDomain: string, root?: string): ResolvedConfig => ({
    applicationId: config.applicationId,
    translationDomain,
    reactCompiler: resolveReactCompilerOptions(config.reactCompiler),
    userEventSignals: resolveUserEventSignals(config.userEventSignals),
    future: resolveFutureFlags(config),
    elements: resolveElementsModule(config.elements?.behaviors, root),
    elementComponents: resolveAppComponents(config.elements, root),
    lazyElements: resolveLazyElements(config.elements),
    constructOnlyProps: resolveConstructOnlyProps(config.elements),
    controlledProps: resolveControlledProps(config.elements),
});

export {
    configSchema,
    APPLICATION_ID_MAX_LENGTH,
    FUTURE_FLAGS,
    LIBRARY_APPLICATION_ID,
    defineConfig,
    isAgentReferenceEnabled,
    isAgentRulesEnabled,
    isGlitterEnabled,
    isValidApplicationId,
    graduatedFutureKeys,
    validateConfig,
    mergeConfig,
    resolveLazyElements,
    resolveElementComponents,
    resolveElementProps,
    resolveFuture,
    resolveAcceptedChildTypes,
    resolveControlledProps,
    resolveMcpSettings,
    resolveOmittedProps,
    resolveReactCompilerOptions,
    resolveConfig,
    type AgentsOptions,
    type DeprecationsOptions,
    type ElementsOptions,
    type FutureOptions,
    type McpOptions,
    type McpSettings,
    type ReactCompilerOptions,
    type ResolvedReactCompilerOptions,
    type ApplicationConfig,
    type Config,
    type ConfigInput,
    type ElementConfigOptions,
    type ElementPropsExport,
    type ModuleExport,
    type ResolvedConfig,
    type ViteOptions,
};
