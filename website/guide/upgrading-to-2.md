---
title: "Upgrading to 2.0"
description: "Migrate a GTKX 1.x application to GTKX 2, including configuration, imports, and native API changes."
---

# Upgrading to 2.0

GTKX 2.0 makes the behaviors previewed in 1.6 unconditional and removes their compatibility APIs. [Prepare on 1.6](/v1/guide/upgrading-to-2#prepare-on-1-6), then move every `@gtkx/*` package to the same 2.x version and work through this checklist. The [changelog](https://github.com/gtkx-org/gtkx/releases) lists each 2.0 prerelease's changes. Do not install `@gtkx/gi` or `@gtkx/jsx`; codegen creates them for the project.

## Before you upgrade

Upgrade to Node.js 26.7 or newer and set `"type": "module"` in `package.json`; GTKX packages are ESM-only and explicitly reject `require()`. Localized projects also need GNU gettext 0.23 or newer; see [Internationalization](/guide/internationalization).

The 2.0 packages require React 19.3 or newer, and `@gtkx/testing` requires Vitest 5.

Use ESM `import` and `export` in application code, configuration files, and their local helpers. Convert `.cjs` and `.cts` files to ESM. Configuration runs through Node's native loader, so TypeScript configuration must use erasable syntax. External CommonJS dependencies remain supported through ESM imports.

## Run the upgrade command

Upgrade `react`, `@types/react`, and `vitest` first, and `i18next` and `react-i18next` if `package.json` lists them, then run the 2.0 upgrade command from the project directory:

::: code-group

```bash [npm]
npx @gtkx/cli@latest upgrade
```

```bash [pnpm]
pnpm dlx @gtkx/cli@latest upgrade
```

:::

It moves every GTKX package in the project or its workspace to the newest 2.x release and installs it; [Updating GTKX](/guide/updating) describes what it changes. The sections of that page from [Type corrections](/guide/updating#type-corrections) on apply too, because they list what changed after 2.0. Later releases need only `npx gtkx upgrade`. On a release day, the package manager's release-age gate can make the command run an older CLI; [Troubleshooting](/guide/troubleshooting#the-create-command-finds-no-version) shows how to run it past the gate.

Stop running apps and dev sessions before the first [`gtkx codegen --force`](/guide/cli#gtkx-codegen) after upgrading.

## Clean up the configuration

Delete the `future` block and any retired ids under `deprecations.silence`. A graduated flag left at `true` is temporarily accepted with a warning; `false` is rejected because the old behavior no longer exists.

GTKX always generates `Adw-1` and `Gtk-4.0`. List only other libraries in `libraries`:

```ts
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.Tasks",
    libraries: ["WebKit-6.0"],
});
```

Listing `Adw-1`, `Gtk-4.0` or the `"*"` wildcard is rejected.

## Behavior changes

<span id="check-the-behavior-changes"></span>Work through the changes that apply to the project, then run `tsc --noEmit`. The typechecker catches the value and tuple changes; `gtkx build` catches stale resource imports.

| Change                                                                                          | What to do                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <span id="byte-sequences-are-uint8array"></span>Byte sequences are `Uint8Array`                 | Check code using array mutation, `Array.isArray`, or JSON serialization.                                                                                                                                                                                                                                                                                                                                                              |
| <span id="a-returned-gobject-value-is-unwrapped"></span>A returned `GObject.Value` is unwrapped | A returned `GObject.Value` is unwrapped and typed `unknown`; narrow it at the call site.                                                                                                                                                                                                                                                                                                                                              |
| <span id="async-results-drop-the-success-boolean"></span>Async results drop the success boolean | Promisified methods omit a leading success boolean from multi-value finish results when failure already rejects. `loadContentsAsync` resolves to `[Uint8Array, string \| null]`.                                                                                                                                                                                                                                                      |
| <span id="inout-records-are-updated-in-place"></span>Inout records are updated in place         | Inout records and boxed values mutate the object passed in instead of repeating it in the return value.                                                                                                                                                                                                                                                                                                                               |
| Deploy work folders name the architecture                                                       | `gtkx deploy` keeps its manifests and work files below `build/<arch>/`. Change scripts that read the Flathub manifest from `build/targets/flatpak/` to `build/x64/targets/flatpak/` or `build/arm64/targets/flatpak/`. Finished packages stay in `build/out`.                                                                                                                                                                         |
| <span id="assets-use-query-imports"></span>Assets use query imports                             | Assets use relative `?resource`, `?icon`, `?font`, or `?url` imports. Settings schemas use query-free relative imports, typed by files [generated beside each schema](#type-settings-schema-imports).                                                                                                                                                                                                                                 |
| <span id="import-changes-restart-the-app"></span>Import changes restart the app                 | Some edits to imports restart the app and reset its state; see [The app restarts instead of refreshing](/guide/troubleshooting#the-app-restarts-instead-of-refreshing).                                                                                                                                                                                                                                                               |
| <span id="builds-keep-only-reached-classes"></span>Builds keep only reached classes             | Generated classes register with their own definitions, so production builds retain only reached bindings. Replace `GObject.typeFromName("GtkRevealer")` with `getClassType(Gtk.Revealer)` from `@gtkx/runtime`: importing a class does not keep it in the build, using it does.                                                                                                                                                       |
| <span id="an-app-without-a-window-quits"></span>An app without a window quits                   | An application ends when its first render has no window and nothing holds it. Render the window first and show a placeholder inside it; see [When the app ends](/guide/application-lifecycle#when-the-app-ends).                                                                                                                                                                                                                      |
| <span id="unknown-construct-properties-throw"></span>Unknown construct properties throw         | Constructing an object with a key that is not one of its properties throws a `TypeError`, as in GJS. Pass such values to the type's constructor function or setters, as in `Gio.Notification.new("Done")`.                                                                                                                                                                                                                            |
| <span id="glib-criticals-are-logged"></span>GLib criticals are logged                           | GLib criticals are logged by GLib, as in C and GJS applications, instead of becoming uncaught exceptions. They no longer end the application or fail tests; see [Error Handling](/guide/error-handling#glib-criticals-and-warnings).                                                                                                                                                                                                  |
| <span id="unanswered-closes-are-undone"></span>Unanswered closes are undone                     | A dialog, tab page, pane, search bar or sheet that the user closes returns to its rendered state unless the app takes the change. Handle `onClosed` or `onCloseAttempt` on Adwaita dialogs, `onClosePage` on a view with JSX tab pages, and the changes of `showSidebar`, `showContent`, `searchModeEnabled` and `open`; see [Closing](/guide/modals-and-portals#closing).                                                            |
| <span id="binding-transforms-take-the-gjs-shape"></span>Binding transforms take the GJS form    | `bindPropertyFull` and `BindingGroup.bindFull` take transforms of the form `(binding, value) => [success, value]`, and `null` selects the default conversion. Rewrite functions that take GLib's closure arguments, `(binding, fromValue, toValue) => boolean`, to return the converted value.                                                                                                                                        |
| <span id="gtkx-rejects-unknown-options"></span>`gtkx` rejects unknown options                   | `gtkx` commands stop with an error on an option they do not define instead of ignoring it, and print the option and the ones the command takes. Remove options GTKX never read from package scripts and CI, and put options meant for the application after `--`, as in `gtkx dev -- --verbose`.                                                                                                                                      |
| <span id="userevent-type-parses-key-names"></span>`userEvent.type` parses key names             | `userEvent.type` presses keys named in braces, so `type(entry, "Ada{Enter}")` activates the entry. Text with a literal `{`, such as JSON, fails with "Unknown key" or "Unclosed key descriptor"; write it as <span v-pre>`{{`</span>. See [Testing](/guide/testing).                                                                                                                                                                  |
| <span id="queries-name-widgets-as-gtk-does"></span>Queries name widgets as GTK does             | A query by role and name can fail, because `@gtkx/testing` names some widgets differently. Leave out a menu item's accelerator (`"Preferences"`, not `"Preferences Ctrl+,"`) and a button's hidden labels. Name the spin button of an `AdwSpinRow` by the row's title and subtitle (`"Skip forward Seconds"`). Find other spin buttons, entries and list rows with `getByDisplayValue` or `getByText`; see [Testing](/guide/testing). |
| <span id="snapshots-print-the-widget-tree"></span>Snapshots print the widget tree               | A snapshot of a widget prints its widget tree, where 1.6 printed only its type, as in `Window {}`. Update the snapshots once with `vitest -u`.                                                                                                                                                                                                                                                                                        |

## Update imports

### Split JSX imports by namespace

The bare `@gtkx/jsx` entry point is removed. Import each element from the subpath for the namespace that declares it:

```tsx
import { AdwHeaderBar } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";
```

### Drop the Adwaita subpaths

Adwaita is part of the core packages. `ComboRow`, `ToastProvider`, and `useToast` moved from `@gtkx/components/adw` to `@gtkx/components`, and the internal `@gtkx/react/adw` entry point is gone:

```tsx
import { ComboRow, ToastProvider, useToast } from "@gtkx/components";
```

`DropDown` and `ComboRow` now call `onSelectionChanged` with `null` when their items become empty. Check for `null` before storing the ID. `selectedId` no longer accepts `null`. A drop-down that has items always shows one of them as chosen, so for a choice that the user has yet to make, start the items with one that stands for none and pass its ID.

Use `useToast().dismissAll()` in place of `useToastOverlay().dismissAll()`. `show()` returns the native `Adw.Toast`; call its `dismiss()` method to dismiss that toast. The forwarding `useToast().dismiss(toast)` method and `ToastOverlayController` type are removed.

### Update runtime imports

Import `createElementComponent` from `@gtkx/react` instead of `@gtkx/react/config`. The config subpath remains for renderer behavior and element registration APIs.

An `ElementBehavior` no longer has `initialize`, `flush`, `teardown`, `deferred` or a `context` argument. Rename `flush` to `committed`, keep the state of each element in a `WeakMap`, and clean up in an effect of the component that renders the element. The constructor now gets only GObject properties, so give a value that must wait a prop name of its own. See [Custom props](/guide/advanced-elements#custom-props).

The generated wrapper-retention helper `retainWrapperClasses` now belongs to `@gtkx/runtime/internal`. Regenerate bindings with `gtkx codegen --force` after upgrading so their bootstrap imports match the runtime.

Use generated APIs instead of the removed runtime backing exports: `GObject.getProperty` and `GObject.setProperty`, ParamSpec accessors such as `spec.flags`, a `GObject.Value` instance's `getBoxed()` and `setBoxed()` methods, `GLib.Regex` matching methods, and generated class-structure methods. Replace `GObject.paramSpecOverride(name, source)` with `GObject.ParamSpec.override(name, source)`.

## Update code by area

### Update application lifecycle code

React applications should keep rendering `AdwApplication` and `AdwApplicationWindow` through JSX; [When the app ends](/guide/application-lifecycle#when-the-app-ends) describes how they end. The replacements below apply to code that manages an application lifecycle directly.

Replace `createApplication(ApplicationClass, props)` with `new ApplicationClass(props)`. This works for Gio, Gtk, Adw, and custom application subclasses. Replace `getApplicationInstance(application)` with `application.getIsRegistered()` and, once registered, `application.getIsRemote()`. Use the `activate` signal to build the primary instance's UI and the `runAsync(argv)` promise to observe completion.

The `ApplicationInstance` and `ApplicationClass` helper types are removed. Use generated application classes and their constructor props directly. Use `Gio.Application` in place of the removed `CommandLineApplication` interface. Runtime shutdown remains `quit()` from `@gtkx/runtime`.

Replace `runApplication(application, argv)` with `application.runAsync(argv): Promise<number>` and `quitApplication(application)` with `application.quit()`. Pass an array beginning with the program name, or `null` or `[]` for no arguments. `RunApplicationResult` is removed. The documentation of `runAsync` in your editor describes when a run ends, how holds keep it running, and what `quit()` does.

### Update Variant values

Import `Variant` from `@gtkx/gi/glib`; its `ByteArray` type is now `VariantByteArray` in that namespace.

The `toVariant` and `fromVariant` helpers are removed. Replace `toVariant(signature, value)` with `new GLib.Variant(signature, value)`, `fromVariant(value)` with `value.deepUnpack()`, and recursive `fromVariant` calls with `value.recursiveUnpack()`. For native replies, `fromVariant("(s)", reply)` becomes `reply.deepUnpack<"(s)">()`. `FromVariantOptions` and `RecursiveFromVariantOptions` are removed too.

Variant dictionaries now use objects for every key type; replace `Map` inputs and reads with object properties. GTKX continues to use exact `bigint` values for 64-bit integers. See [GVariant values](/guide/calling-native-apis#gvariant-values).

### Move GObject ownership into JSX

The settings hooks no longer create a `Gio.Settings` instance. Wrap the components that call them in `<SettingsProvider schema={schema}>` from `@gtkx/react`, which owns the instance and renders its children once it exists. `useSetting(schema, key)` and `useBindSetting({ schema, key, object, property })` keep their arguments and take the instance from the provider. [The settings instance](/guide/settings#the-settings-instance) shows the provider.

`useProperty`, `useSignal`, and `useBindSetting` now take a mounted instance rather than a mutable ref object. Store callback-ref values in state and pass the value to the hook so subscriptions follow replacement and unmounting. Remove imports of the deleted `RefProp` type. See [Objects that JSX creates](/guide/native-state#objects-that-jsx-creates) for the pattern.

### Give form choices explicit values

A form `ComboRow` now controls a non-nullable string field. Replace `null` or `undefined` defaults with an item ID that exists in the choices. GTKX preserves that ID while an asynchronous source is empty, so reloading choices does not alter the form value or dirty state. See the [`ComboRow` reference](/reference/@gtkx/forms/functions/ComboRow).

### Update internationalization

Keep catalog declarations in ESM files and use the exact names `t`, `useTranslation`, `Trans`, or `TransWithoutContext`; replace imported aliases, `i18n.t` member calls, keys that are neither string literals nor typed as a union of them, and CommonJS declarations with those static forms. Import them from `@gtkx/i18n`, because extraction no longer reads the messages of `useTranslation` and `Trans` from `react-i18next`. It also no longer follows a `t` received through `withTranslation`, the `Translation` render prop or a function parameter, as 1.6 did: codegen leaves those messages out without an error and keeps their translations as obsolete PO entries, and `tsc` then rejects their keys. It does not reject them in a component written inside the call, as in `withTranslation()(({ t }) => …)`, so search for `withTranslation(`. Import `t` from `@gtkx/i18n` or call `useTranslation()` in those modules; the next codegen run restores the obsolete translations.

Replace the removed positional plural overload:

```ts
t("{{count}} file", {
    count,
    defaultValue_one: "{{count}} file",
    defaultValue_other: "{{count}} files",
});
```

Run codegen after migrating. The generated declaration now uses i18next's standard `CustomTypeOptions` resources instead of GTKX's strict translation registry, so remove imports of GTKX-specific registry types and use types exported by `i18next` or `react-i18next`.

GTKX no longer reads `GTKX_LOCALE_DIR`. If your Vitest configuration tests compiled catalogs, pass their directory to the plugin instead:

```ts
plugins: [gtkx({ localeDir: resolve(import.meta.dirname, "dist/locale") })],
```

See [Test translations](/guide/internationalization#test-translations).

### Type settings schema imports

Codegen, `gtkx dev` and `gtkx build` write the types of each GSettings schema the project imports beside it, as `<name>.gschema.d.xml.ts`, instead of declaring schemas in `node_modules/.gtkx/env.d.ts`. TypeScript reads these files only with [`allowArbitraryExtensions`](https://www.typescriptlang.org/tsconfig/#allowArbitraryExtensions), so enable it and keep the generated files out of version control:

```json [tsconfig.json]
{
    "compilerOptions": {
        "allowArbitraryExtensions": true
    }
}
```

```text [.gitignore]
*.d.xml.ts
```

A schema import with a wrong path now fails `tsc`, and schemas with the same file name in different directories get their own types. Codegen warns while a project with schemas lacks the option.

## Replace removed and renamed APIs

<span id="replace-removed-apis"></span>

| Replace                                                                                                                   | With                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `object.addEventListener(name, handler)`                                                                                  | `object.on(name, handler)`                                                                                                        |
| `object.removeEventListener(name, handler)`                                                                               | `object.off(name, handler)`                                                                                                       |
| A method with its class name in front, such as `menuButton.menuButtonSetDirection(…)` or `treeView.treeViewGetCursor()`   | The plain name, as in `menuButton.setDirection(…)` and `treeView.getCursor()`, which called the method of the parent class in 1.6 |
| `cancellable.connect("cancelled", handler)`, and the same on a `Gio.Socket`, `Gio.SocketClient` or `Gio.SocketConnection` | `cancellable.on("cancelled", handler)`, because `connect` is now a method of the class itself                                     |
| `Gdk.RGBA.create(css)`                                                                                                    | `new Gdk.RGBA()` followed by a checked `parse(css)`                                                                               |
| `Graphene.Point.create(x, y)`                                                                                             | `new Graphene.Point({ x, y })`                                                                                                    |
| `Graphene.Rect.create(x, y, width, height)`                                                                               | `new Graphene.Rect().init(x, y, width, height)`                                                                                   |
| `Graphene.Size.create(width, height)`                                                                                     | `new Graphene.Size({ width, height })`                                                                                            |
| `GObject.buildValue(...)`                                                                                                 | Pass the JavaScript value, or initialize `new GObject.Value()`                                                                    |
| `getObjectProperty(...)`                                                                                                  | `GObject.getProperty(object, name)`                                                                                               |
| `setObjectProperty(...)`                                                                                                  | `GObject.setProperty(object, name, value)`                                                                                        |
| `@gtkx/gi/cairo`                                                                                                          | `@gtkx/cairo`                                                                                                                     |
| `@gtkx/components/adw`                                                                                                    | `@gtkx/components`                                                                                                                |
| `animated.GtkLabel`                                                                                                       | `animated(GtkLabel)`                                                                                                              |
| `AnimatedElements`                                                                                                        | `AnimatedElementMap`                                                                                                              |

The cairo stub-constructor `*ConstructorProps` aliases have no replacement because their constructors no longer exist.

### Record constructors

_This change only affects code that constructs records with `new` or uses their `*ConstructorProps` types._

Record constructors now take a props object only when the record has public writable value fields, a supported native default constructor, or the zero-initialization contract of `GObject.Value`. For other records, `new` calls the record's native `new` constructor with the given arguments, as in GJS: `new GLib.String(text)` calls `GLib.String.new(text)`, and `new GLib.VariantType("s")` calls `GLib.VariantType.new("s")`. Records without a `new` constructor, or whose first zero-argument constructor has another name, come only from their native factories, such as `Graphene.Matrix.alloc().initIdentity()`. `GLib.Error` is an exception: `new GLib.Error(domain, code, message)` works, as in GJS. The synthetic `*ConstructorProps` types of all these records are removed. `GLib.String` exposes `str`, `len`, and `allocatedLen` as readonly; use methods such as `assign`, `append`, and `truncate` to update its buffer.

### Methods that return native addresses

_This change only affects code that reads raw native memory, such as the contents of `GLib.Bytes`, `GLib.Variant` or `Gio.MemoryOutputStream`._

Generated methods that expose unmanaged native addresses are omitted. Replace `GLib.Bytes.getRegion` with `getData` or `newFromBytes`, use `GLib.Variant.getDataAsBytes` instead of `getData`, and close a `Gio.MemoryOutputStream` before calling `stealAsBytes` instead of `getData` or `stealData`.

### `sink()` on closures and param specs

_This change only affects code that creates a `GObject.Closure` or `GObject.ParamSpec` and sinks it itself._

Remove calls to `GObject.Closure.sink()` and `GObject.ParamSpec.sink()`. These generated methods are removed as part of the GTKX 2 ownership model: native handles manage reference sinking and release automatically, so no replacement call is needed.

### `@gtkx/gl` debug output and sync waits

_This change only affects apps that use `@gtkx/gl`._

`@gtkx/gl` no longer exposes `debugMessageCallback`, whose native contract requires callback lifetime management; remove those calls. `getDebugMessageLog` takes no arguments and returns the logged messages as `{ source, type, id, severity, message }` objects. Replace `clientWaitSyncLoop` with the generated `clientWaitSync`, which accepts the full timeout as a `bigint`.

### Test compositor

_This change only affects test setups that chose a compositor other than the default, Sway._

Headless displays always run Sway, so the Vitest plugin no longer accepts a `compositor` option and `@gtkx/vitest` no longer exports `CompositorId`. Delete the option and any `CompositorId` imports; tests need Sway, as described in the [testing setup](/guide/testing#setup).

### Rename slot props

Child slots now use their GtkBuilder child type names. Rename `topBar` and `bottomBar` on `AdwToolbarView` to `top` and `bottom`, and `overlays` on `GtkOverlay` to `overlay`. `AdwExpanderRow` takes its nested rows as children instead of the `rows` prop:

```tsx
<AdwExpanderRow title="Advanced">
    <AdwSwitchRow title="Sync" />
</AdwExpanderRow>
```

The old names are no longer accepted.

## Verify the upgrade

```bash
npx gtkx codegen --force
npx tsc --noEmit
npx gtkx build
```

Finally run the application and inspect it. `@gtkx/react` now registers the Adwaita elements itself, so every application initializes the Adwaita stylesheet and the build depends on the Adwaita introspection and runtime libraries even when it renders no Adwaita widget.

For current configuration and binding behavior, see [Configuration and Codegen](/guide/configuration-and-codegen) and the [API reference](/reference/).
