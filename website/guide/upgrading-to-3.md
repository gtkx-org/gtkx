---
title: "Upgrading to 3.0"
description: "Prepare a GTKX 2.x application for GTKX 3.0 by adopting its future flags and moving off the APIs it will remove."
---

# Upgrading to 3.0

GTKX 3.0 will make the behavior behind each `future` flag the default and remove the APIs that 2.x releases deprecate. You can adopt every change on 2.x, one at a time, before you upgrade. [Releases](/releases) gives the schedule.

## Prepare on 2.x

### Turn on the future flags

A project that `npm create gtkx` scaffolds has every flag on. In an older project, set one flag in `gtkx.config.ts`:

```ts
export default defineConfig({
    applicationId: "com.example.Tasks",
    future: { v3ControlledRestore: true },
});
```

Regenerate the bindings, which many flags change and `tsc` reads, then check the types:

```bash
npx gtkx codegen && npx tsc --noEmit
```

Run your tests too, and fix what changes before you enable the next flag.

[`FutureOptions`](/reference/@gtkx/config/index/type-aliases/FutureOptions) describes each flag in full:

| Flag                          | With the flag on                                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v3ControlledRestore`         | A prop that holds state the user edits returns to its rendered value after each change unless a handler renders the new one, and leaving it out leaves the value to the widget. [Controlled Props](/guide/controlled-props) covers it.                                                                                            |
| `v3SettingWriteErrors`        | The setter `useSetting` returns throws when GSettings refuses the write.                                                                                                                                                                                                                                                          |
| `v3ToastShowErrors`           | `show` from `useToast` throws while its `ToastProvider` is mounted without a `ToastOverlay`.                                                                                                                                                                                                                                      |
| `v3StyleManagerElementErrors` | An `AdwStyleManager` element that GTKX would construct throws. Pass the element to the `styleManager` prop of `AdwApplication`.                                                                                                                                                                                                   |
| `v3ChildPlacementErrors`      | An element throws where its library does not support it or a change to it, such as a row outside a `GtkListBox`, a page element outside its container, a label in an `AdwPreferencesDialog`, or a removed `AdwShortcutsDialog` section. Wrap rows in a `GtkListBox` or `AdwPreferencesGroup`, and key the dialog by its sections. |
| `v3CollectWrappers`           | The garbage collector frees the JavaScript object of a GObject that native code still holds, once JavaScript no longer references it and it carries no state. A `WeakMap` or `WeakRef` that held it no longer finds it.                                                                                                           |
| `v3UntouchedEnvironment`      | A production build no longer prepends its directory to `GSETTINGS_SCHEMA_DIR` and `XDG_DATA_DIRS`. Code that creates `Gio.Settings` itself passes `settingsSchema: lookupSettingsSchema(schema)`, with the function from `@gtkx/react/settings`.                                                                                  |
| `v3PointerCrossings`          | Every pointer helper of `@gtkx/testing` moves the pointer onto its target before it presses, scrolls or drops, so the widgets there get `enter` and keep the `:hover` state, as `hover` does.                                                                                                                                     |
| `v3RealKeyEvents`             | `userEvent.keyboard` of `@gtkx/testing` hands each key to GTK as the compositor does, so `{Shift>}a` types `A`, and a key that the keyboard layout lacks and that is not a character throws.                                                                                                                                      |
| `v3SpokenNames`               | `@gtkx/testing` names each widget as screen readers speak it. Query a widget by what a screen reader says, such as `"Expanded Content"` for an expanded expander, and find a widget that loses its name by its role or its text.                                                                                                  |
| `v3SignalHandlerArguments`    | A signal handler receives an array without the separate argument that holds its length, and what a `GObject.Value` argument holds instead of the value object.                                                                                                                                                                    |
| `v3InterfaceMethodPrecedence` | A method of an interface that a class implements replaces the inherited method of the same name. `activateAction` on an application window then takes a name without its prefix, so [run actions through a widget](/guide/actions#running-an-action-from-code).                                                                   |
| `v3NullArrayReturns`          | A nullable `GPtrArray`, `GArray` or `GByteArray` result is `null` when C gives NULL, instead of an empty array.                                                                                                                                                                                                                   |
| `v3NullableGetters`           | A property's getter, such as `Gtk.AlertDialog.getMessage`, can return `null` where the property can read it. Handle the `null`, or report a getter that never returns one so that GTKX types it without `null`.                                                                                                                   |
| `v3UseGlitter`                | The app runs on GTKX's own build of GTK 4.22 and libadwaita 1.9 in development, tests and every package. The bindings offer the API of GLib 2.84. Remove GTK and libadwaita from `deploy.depends` and `deploy.minimumLibraryVersions`. [GTK from Glitter](/guide/configuration-and-codegen#gtk-from-glitter) covers the rest.     |
| `v3KeptSplitViewContent`      | Going back to the sidebar of a collapsed split view navigator keeps the content screens and their state. Read the open route at the state's `index`, which is `0` while the sidebar shows, instead of last in `routes`. [Collapsing the panes](/guide/split-view-navigator#collapsing-the-panes) covers it.                       |
| `v3WiderPropTypes`            | The arrays in the types of props, `ListItem`, `ListSection`, constructor properties, callback results, `GLib.VariantInput` and `Gio.DBusImplementation` are `readonly`, and a JSX prop for a GType also takes a class or an enumeration. Copy an array you read out of such a type before changing it, or type it as `readonly`.  |
| `v3NullableReturns`           | The type of a result includes `null` when its library documents that it can be `NULL`, as `Gio.SimpleActionGroup.lookup` does for a missing action, and a constructor that returns `NULL` returns `null` instead of throwing. Handle the `null`, or report a result that is never `NULL`.                                         |
| `v3KeptExpandedIds`           | A tree `ListView` or `ColumnView` keeps the `expandedIds` of rows that a collapsed row hides or that have not loaded yet, and expands them once they show. `onExpandedChange` runs only when a row expands or collapses, and adds or removes only its id. Leave out the ids of removed items yourself where they matter.          |
| `v3ExactNavigationTypes`      | The `onCreateTab` of a tab view navigator returns the name of one of its screens and the params of that screen, and the `viewSwitcher` that a custom `header` of a tab navigator receives is an element or `undefined`. Correct the names and params that `tsc` reports. Added in 2.10.                                           |
| `v3TypedFormChoices`          | The IDs of the choices of the form `ComboRow` take the type of its field, and `onSelectionChanged` receives that type. Correct the IDs that `tsc` reports, and type a table of choices by the field, as in `ListItem<string, Values["sort"]>[]`. Added in 2.10.                                                                   |
| `v3ClosedReplyDescriptors`    | The file descriptors that a method exported with `Gio.exportDBusObject` returns close once the reply is sent. Return a new `Gio.UnixFDList` from each call, and add a descriptor that must stay open with `append`, which duplicates it. Added in 2.10.                                                                           |
| `v3IgnoredViteConfig`         | `gtkx dev`, `gtkx storybook` and `gtkx build` ignore a `vite.config.ts` in the project. Move its plugins to `vite.plugins` in `gtkx.config.ts`, and its test options to `vitest.config.ts`. [Vite plugins](/guide/configuration-and-codegen#vite-plugins) covers it. Added in 2.10.                                               |
| `v3ExactOutputTypes`          | An object, string or `Map` that a call returns beside a boolean is `T \| null`, as in `Gst.TagList.getString`, because it is `null` when the call returns `false`. A number that a virtual method or callback returns is never `null`, and `GLibUnix.openPipe(flags)` returns the descriptors. Handle the `null`. Added in 2.10.  |
| `v3OptionalSchemaPath`        | A component that types a prop with `TypedSettingsSchema` also takes the import of a relocatable schema without `at(path)`. Where the component reads the schema's `path` or passes the schema to `SettingsProvider`, `readSetting` or `writeSetting`, add `& Pick<SettingsSchema, "path">` to the type. Added in 2.10.            |
| `v3ExactItemIds`              | A `selectedId`, `selectedIds` or `expandedIds` of `@gtkx/components` takes only IDs that the type of its items has, so a misspelled one no longer compiles. Correct the IDs that `tsc` reports, and type the state that holds an ID by the items, as in `useState<"light" \| "dark">("light")`. Added in 2.10.                    |
| `v3ExactPropTypes`            | The types refuse an element for a prop that only refers to a widget, text in a slot, a misspelled `notify::` name, a write to a read-only record in a handler prop, a number key for an enum property, and a popover's `layoutManager`. `drawFunc` and behavior hooks get exact types. Correct what `tsc` reports. Added in 2.10. |
| `v3InvalidTextErrors`         | A string from a native library that is not valid UTF-8, such as the path of a file named in Latin-1, throws where the app reads it, instead of reading with replacement characters. Identify such a file with `Gio.File.getUri`, and show its name with `Gio.File.getParseName`. Added in 2.10.                                   |
| `v3AsyncVfuncs`               | [One method that returns a promise](/guide/subclassing-advanced#asynchronous-virtual-functions) implements an asynchronous virtual method, as in `vfuncAcquireAsync(signal)`, and `vfuncAcquireFinish` is gone. Return the result or throw instead of completing a `Gio.Task`, and await calls through `super`. Added in 2.10.    |
| `v3ExactHandlerTypes`         | Handlers of declared signals, and `emit`, take their types from `paramTypes`. The functions given to `Gio.busOwnName`, `registerObject` and `bindWithMapping` are typed too. Type an argument that can be `null` with [`TypedGType`](/reference/@gtkx/runtime/type-aliases/TypedGType). Added in 2.10.                            |
| `v3ProvidedObjectErrors`      | An element of an object that has an effect only when its library creates it, such as `GtkTooltip`, `GtkListItem` or `GtkSourceHover`, throws and leaves the types. Use the object that the library provides, which the error names, such as the one that `getHover()` returns on a source view. Added in 2.10.                    |

The flags from `v3SignalHandlerArguments` to `v3UseGlitter`, `v3WiderPropTypes`, `v3NullableReturns`, `v3ExactNavigationTypes`, `v3TypedFormChoices`, `v3ExactOutputTypes`, `v3OptionalSchemaPath`, `v3ExactItemIds`, `v3ExactPropTypes`, `v3AsyncVfuncs`, `v3ExactHandlerTypes` and `v3ProvidedObjectErrors` change the generated bindings, so projects that share them, such as the apps of a pnpm workspace, must set them alike, and so must a configuration file that you select with [`--config`](/guide/cli#selecting-another-configuration).

### Replace deprecated APIs

Your editor strikes through a deprecated name and shows its replacement, and `tsc` accepts the name until 3.0. To list a project's deprecated uses, also in CI, run the [`no-deprecated`](https://oxc.rs/docs/guide/usage/linter/rules/typescript/no-deprecated) rule of [Oxlint](https://oxc.rs/docs/guide/usage/linter/type-aware), which reads the types:

```bash
npm install --save-dev oxlint oxlint-tsgolint
npx gtkx codegen
npx oxlint --type-aware -A all -D typescript/no-deprecated src
```

The last command fails while it finds a deprecated use. It also reports what the libraries themselves deprecate, such as `GtkComboBoxText`; the messages about GTKX's own APIs name 3.0. typescript-eslint has the same rule, [`@typescript-eslint/no-deprecated`](https://typescript-eslint.io/rules/no-deprecated/), for a project whose TypeScript version it supports.

The rule does not report some uses in this table, so search for them: the `trusted` arguments, a missing `itemClass`, the `notify::` names and the `children` of a dialog.

| Deprecated                                                                                                       | Use instead                                                                                                                 | Package            | Since |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------ | ----- |
| `overlayRef` on `ToastProvider`                                                                                  | Render `ToastOverlay` in place of `AdwToastOverlay` and pass no ref                                                         | `@gtkx/components` | 2.1   |
| The size estimate props `estimatedItemHeight` and `estimatedItemWidth`                                           | Remove them; a cell that needs a minimum size renders a widget with `heightRequest` or `widthRequest`                       | `@gtkx/components` | 2.2   |
| `ELEMENTS` from `@gtkx/react/config`                                                                             | Export element behaviors from the module that `elements.behaviors` names in `gtkx.config.ts`                                | `@gtkx/react`      | 2.2   |
| The ready callback of a promisified function, such as `Gio.File.copyAsync`                                       | Leave out the callback and await the returned promise                                                                       | `@gtkx/gi`         | 2.3   |
| `SettingsSchemaOf`                                                                                               | [`TypedSettingsSchema`](/reference/@gtkx/react/index/type-aliases/TypedSettingsSchema)                                      | `@gtkx/react`      | 2.5   |
| `indentOf`                                                                                                       | `getIndent`                                                                                                                 | `@gtkx/utils`      | 2.5   |
| `SignalBaseClass`                                                                                                | [`SignalClass`](/reference/@gtkx/runtime/type-aliases/SignalClass), the type `withSignals` returns                          | `@gtkx/runtime`    | 2.5   |
| An `onNotify…` prop of a write-only property, such as `onNotifyBackground`                                       | Remove it; GObject never notifies a write-only property                                                                     | `@gtkx/jsx`        | 2.5   |
| The `notify::` name of a write-only property, such as `notify::background`                                       | Remove it; GObject never notifies a write-only property                                                                     | `@gtkx/gi`         | 2.5   |
| `CallbackMarshalError` and `ClosureMarshalError`                                                                 | Remove the code that catches them; nothing throws them                                                                      | `@gtkx/runtime`    | 2.5   |
| `children` of a dialog that builds its own content, such as `GtkAboutDialog` or `GtkFileChooserDialog`           | Remove the child; it replaces the dialog's content                                                                          | `@gtkx/jsx`        | 2.5   |
| The `trusted` argument of `GLib.Variant.newFromBytes` and `Gio.SettingsSchemaSource.newFromDirectory`            | Leave out the argument; the data is always checked                                                                          | `@gtkx/gi`         | 2.5   |
| The `trusted` argument of `OSTree.contentFileParse`, `OSTree.contentFileParseAt` and `OSTree.contentStreamParse` | Remove the argument when you upgrade; the data is always checked                                                            | `@gtkx/gi`         | 2.5   |
| A type argument to `useListModelItems` without `itemClass`, such as `useListModelItems<Gtk.StringObject>(model)` | Pass the class, as in `useListModelItems(model, Gtk.StringObject)`; 3.0 will take the item type only from `itemClass`       | `@gtkx/react`      | 2.5   |
| A type argument to `ListItemFactory` without `itemClass`, such as `<ListItemFactory<Gtk.StringObject> …>`        | Pass the class, as in `<ListItemFactory itemClass={Gtk.StringObject} …>`; 3.0 will take the item type only from `itemClass` | `@gtkx/components` | 2.5   |
| `BUILTIN_ELEMENTS` from `@gtkx/react/config`                                                                     | Remove the import; the renderer registers the built-in element configs itself                                               | `@gtkx/react`      | 2.6   |
| `getWrapperClass`, `installMixins` and `trimFinish`                                                              | Remove the calls; only GTKX's own code needs them                                                                           | `@gtkx/runtime`    | 2.6   |
| `valueIsA`                                                                                                       | `typeIsA` with the type that `getClassType` returns                                                                         | `@gtkx/runtime`    | 2.6   |
| `coerceObjectProperty`                                                                                           | `coerceProperty`                                                                                                            | `@gtkx/runtime`    | 2.6   |
| `JavaScriptCore.Value.objectDefinePropertyAccessor`                                                              | Define the property in a script that `Context.evaluate` runs; its accessors could pass no value                             | `@gtkx/gi`         | 2.10  |
| The `add…` methods of `JavaScriptCore.Class`, such as `addConstructor`                                           | Define the class in a script; no instance of a registered class can exist                                                   | `@gtkx/gi`         | 2.10  |
| `removeNotify` and `removeRawNotify` of `GUPnP.ServiceProxy`                                                     | Remove the call, which never finds the callback, and have the callback ignore what you no longer need                       | `@gtkx/gi`         | 2.10  |
| `Atspi.DeviceListener.removeCallback` and `Atspi.EventListener.deregisterFromCallback`                           | Remove the call, which never finds the callback, and have the callback ignore what you no longer need                       | `@gtkx/gi`         | 2.10  |
| A function passed to `Gst.debugRemoveLogFunction`                                                                | Pass `null`, which removes the default log function; the call never finds a function that you added                         | `@gtkx/gi`         | 2.10  |
