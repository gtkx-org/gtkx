---
title: "Updating GTKX"
description: "Move a GTKX project or workspace to a newer release with gtkx upgrade."
---

# Updating GTKX

GTKX packages are released together under one version and depend on that exact version of each other, so a project moves all of them at once. To move a project to the newest release on the dist-tag it follows, such as `latest`, run [`gtkx upgrade`](/guide/cli#gtkx-upgrade) from the project directory:

```bash
npx gtkx upgrade
```

`gtkx dev` tells you when a newer release is available on that dist-tag, unless you [turn the notice off](/reference/@gtkx/config/index/type-aliases/Config#updatenotifier).

To move a 1.x project to 2.0, follow [Upgrading to 2.0](/guide/upgrading-to-2) instead. To prepare a 2.x project for 3.0, and to list the deprecated APIs it still uses, follow [Upgrading to 3.0](/guide/upgrading-to-3).

Read the [changelog](https://github.com/gtkx-org/gtkx/releases) before you update: it lists each release's changes, with breaking changes apart. The sections below list what to change in your code.

## What the command changes

The command rewrites every GTKX package version in the project, or in each package of its workspace, including pnpm and Yarn catalog entries, and keeps their range operators. It then installs and deduplicates with the project's package manager.

A package that [uses Glitter](/guide/configuration-and-codegen#gtk-from-glitter) without `@gtkx/glitter` gets it as a development dependency. `@gtkx/glitter` has versions of its own, which the command leaves alone. Update it with your package manager.

<span id="release-days"></span>If the upgrade fails, the command restores each `package.json`, the lockfile and the package manager's settings, so the project stays on its previous release.

To go back to an earlier release, restore `package.json` and the lockfile from version control.

<span id="projects-on-2-0-0-beta-12-or-earlier"></span>A project on 2.0.0-beta.12 or earlier has a CLI without the `upgrade` command. Run the newer one once with `npx @gtkx/cli@latest upgrade`.

## Type corrections

These releases corrected types that did not match the library, so code that compiled before can fail `tsc` after you update. Run `gtkx codegen` before `tsc`, because `tsc` reads the generated bindings. From 2.10 on, a correction that rejects such code waits behind a [`future` flag](/guide/upgrading-to-3#turn-on-the-future-flags) instead.

| No longer compiles                                                                                                                                                            | What to change                                                                                                                  | Since |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Changing the `items`, `sections`, `columns` or ID array read from the props of a list component, as in `props.items.sort()`                                                   | Copy the array first, as in `props.items.toSorted()`.                                                                           | 2.8   |
| `new` on a class whose working objects only its library creates, such as `Gtk.PrintContext`                                                                                   | Use the object that the library gives you, such as the one the `draw-page` signal passes.                                       | 2.8   |
| `null` for a prop or setter that refuses it, such as `label` on `GtkLabel`, `spacing` on `GtkBox` or `Gio.Notification.setBody`                                               | Pass `undefined` to leave a prop out, as in `label={title ?? undefined}`, and call the setter only with a value.                | 2.5   |
| Using a value that can be `null` without a check, such as `iconName` of an `Adw.ActionRow`, the value its `onNotifyIconName` receives, or a record field that holds a pointer | Handle the `null`.                                                                                                              | 2.5   |
| Leaving out a property that the library needs, such as `file` of `Gio.FileIcon` or `swipeable` of `AdwSwipeTracker`                                                           | Pass the property.                                                                                                              | 2.5   |
| `new` or an element for an object that only its library creates, such as `Gio.InetAddress` or `GtkSettings`                                                                   | Get the object from the library, as with `Gio.InetAddress.newFromString` or `Gtk.Settings.getDefault`.                          | 2.5   |
| An element for a prop that takes an object which its library creates, such as `selectedPage` on `AdwTabView`                                                                  | Pass the object, such as one that you keep in state from a ref.                                                                 | 2.5   |
| Writing a record field that holds a pointer, a string or an array's length, such as `font` of `Pango.Analysis`, or any field of a record that its library keeps               | Copy the record to change it, or set the value through a function of its library.                                               | 2.5   |
| A handler for `useSignal` with `isImmediate: true` whose parameters cannot be `undefined`                                                                                     | Make the parameters optional; the immediate call passes none.                                                                   | 2.5   |
| A key other than `"true"` or `"false"` for a `GLib.Variant` dictionary with boolean keys                                                                                      | Use those keys.                                                                                                                 | 2.5   |
| Passing `registerClass` a class that does not extend a GObject class, or declaring a signal with an upper-case letter                                                         | Extend `GObject.Object`, and name the signal in lower case, as in `count-changed`.                                              | 2.5   |
| A function that runs in a forked child, such as the child setup of `GLib.spawnAsync`                                                                                          | Pass `null`; JavaScript cannot run there.                                                                                       | 2.5   |
| Reading only the boolean of `getChannelBindingData` of `Gio.TlsConnection` and `Gio.DtlsConnection`                                                                           | Read it from the first item of `[boolean, Uint8Array]`.                                                                         | 2.5   |
| A second argument to `GObject.Object.getv`                                                                                                                                    | Call `getv(names)`, which returns the values.                                                                                   | 2.5   |
| A ready handler of `Gio.File.copyAsync` or `moveAsync` whose source is a `GObject.Object`                                                                                     | Type the handler as `Gio.AsyncReadyCallback`, whose source can be `null`, or leave it out and await the promise that 2.3 added. | 2.2.2 |
| Binding a setting with `useBindSetting` to a property of another type, such as a string key to `active`                                                                       | Bind a property that takes the type of the key.                                                                                 | 2.2   |
| A value that can be `undefined` for a required argument, such as the `prefix` of `GLib.prefixErrorLiteral`                                                                    | Pass a value.                                                                                                                   | 2.1   |

## Removed in 2.12

GTKX 2.12 removed this option of `gtkx.config.ts`. [Glitter](/guide/configuration-and-codegen#gtk-from-glitter) is an npm package now, whose version is the release of Glitter:

| Option                                           | What to change                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `glitter.version`, and its type `GlitterOptions` | Install the release that you want as a development dependency, such as `@gtkx/glitter@50.49.0` for Glitter 50.49, and set `glitter: true`. |

## Changed in 2.11

A project that sets [`future.v3UseGlitter`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3useglitter) now generates its bindings from the GIR files of Glitter 50.33, which correct these types. Run `gtkx codegen`, then correct what `tsc` reports:

| API                                                                                                                                                                                                                                                                                              | What to change                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `GLibUnix.openPipe` and `GLib.unixOpenPipe`, which take only the flags                                                                                                                                                                                                                           | Read the descriptors from the result, as in `const [, fds] = GLibUnix.openPipe(flags)`. |
| `GLibUnix.signalAddFull`                                                                                                                                                                                                                                                                         | Call `GLibUnix.signalAdd`, which takes the same arguments.                              |
| `newFromBytes` called on a `GLib.Bytes`                                                                                                                                                                                                                                                          | Call the static method, as in `GLib.Bytes.newFromBytes(bytes, offset, length)`.         |
| `newFromStreamAtScaleAsync` and `saveToStreamvAsync` of `GdkPixbuf.Pixbuf`, which return a promise                                                                                                                                                                                               | Leave out the callback and `await` the result.                                          |
| A result that can be `null`, such as that of `Gdk.Event.getEventSequence`, `GdkPixbuf.PixbufAnimation.getStaticImage`, `Gio.AppInfo.getSupportedTypes` or `Gio.TlsDatabase.lookupCertificateIssuer`                                                                                              | Handle the `null`.                                                                      |
| The `connection` that a `Gio.BusNameLostCallback` or `Gio.BusNameVanishedCallback` receives, which can be `null`                                                                                                                                                                                 | Type the parameter as `Gio.DBusConnection \| null`.                                     |
| With GtkSourceView, VTE or libshumate from Glitter: the results of `GtkSource.View.getMarkAttributes`, `Vte.Terminal.searchGetRegex`, `Vte.getUserShell`, and `getTileAsync` and `getTileFinish` of `Shumate.FileCache`, and the arguments of `hyperlink-hover-uri-changed`, which can be `null` | Handle the `null`.                                                                      |

A project that sets [`future.v3ExactPropTypes`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3exactproptypes) can no longer give a `GtkPopover` a `layoutManager`, which GTK does not support: `tsc` reports the prop, and the element throws. Set it on a widget inside the popover.

## Changed in 2.10

GTKX 2.10 adds to these types, so code that depends on their earlier form can need an edit:

| API                                                                                                                                         | What to change                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| The setter of `useSetting`, which also takes an updater function                                                                            | Where you take the type of the value from the setter's parameter, take it from the value, as in `typeof name`.         |
| `toHaveAccessibleState`, `toHaveAccessibleProperty` and `toHaveValue` of `matchers` in `@gtkx/testing`, which also take asymmetric matchers | Assert with `expect`. In a matcher of your own, pass its `this`, as in `matchers.toHaveValue.call(this, received, 3)`. |
| `submenu` and `section` of an entry in the `items` of a `GMenu`, which also take a `Gio.MenuModel`                                          | Where you read one as an array, check it with `Array.isArray` first.                                                   |
| `Config` of `@gtkx/testing`, which has the new `isReactStrictMode`                                                                          | Set it in an object that you type as `Config`, or type the object as `Partial<Config>`.                                |

## Removed in 2.10

`registerClass` no longer accepts a direct subclass of the classes below, because each requires a virtual function that JavaScript cannot implement. It throws a `TypeError`, and `tsc` reports most of these calls. A subclass of one of the library's own subclasses, such as `Gio.InetSocketAddress`, still registers.

| Class                                        | What to use instead                                                                                                                                                                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Gio.DBusInterfaceSkeleton`                  | [`Gio.exportDBusObject`](/guide/dbus)                                                                                                                                                                                               |
| `Gio.InputStream`, and `Gio.FileInputStream` | `Gio.MemoryInputStream` or [a pipe](/guide/streams#passing-data-to-a-gio-reader), or, with `future.v3AsyncVfuncs`, a subclass that [implements `vfuncReadAsync` and `vfuncSkip`](/guide/subclassing#asynchronous-virtual-functions) |
| `Gio.SocketAddress`                          | `Gio.InetSocketAddress` or `Gio.UnixSocketAddress`                                                                                                                                                                                  |
| `Gio.SocketControlMessage`                   | `GioUnix.FDMessage` or `Gio.UnixCredentialsMessage`                                                                                                                                                                                 |
| `Soup.Auth`                                  | The `Authorization` header of the request                                                                                                                                                                                           |
| `GstBadAudio.NonstreamAudioDecoder`          | Nothing replaces it.                                                                                                                                                                                                                |

`new Gio.FileInputStream()` and `new Gio.FileOutputStream()` throw an `Error`, `tsc` reports them, and `<GFileInputStream>` and `<GFileOutputStream>` are no longer JSX elements, because neither class implements reading or writing itself. Open a file with the `read`, `create`, `replace` or `appendTo` method of a `Gio.File` instead. The streams that these methods return work as before.

## Removed in 2.7.2

GTKX 2.7.2 no longer generates `HarfBuzz.bufferDeserializeGlyphs` and `bufferDeserializeUnicode`, because they return an address inside the text they are given. Nothing replaces them.

## Removed in 2.7

GTKX 2.7 no longer generates `GstMpegts.Descriptor.parseAudioPreselectionList` and `parseAudioPreselectionDump`, nor the function form `GstMpegts.descriptorParseAudioPreselectionDump`, because it cannot copy the records they list. Nothing replaces them.

It no longer generates these functions either, because the wrapper releases the value it holds. Delete the calls; nothing replaces them:

- `GioUnix.mountFree`
- `GIRepository.BaseInfo.clear`
- `GstMpegts.dvbComponentDescriptorFree`
- `GstRtsp.rtspRangeFree`
- `Gtk.targetTableFree` of GTK 3
- `Poppler.Page.freeAnnotMapping`, `freeFormFieldMapping`, `freeImageMapping`, `freeLinkMapping`, `freeTextAttributes` and `selectionRegionFree`
- `Soup.headerFreeParamList`

## Removed in 2.5

GTKX 2.5 no longer generates these functions, because they did not work from JavaScript or were not safe to call:

| API                                                                                   | What to change                                                                                     |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `getText`, `getTextIncludeTrailingSpaces` and `getTextRange` of `Vte.Terminal`        | Call `getTextFormat`, or `getTextRangeFormat` for a range.                                         |
| `Gio.Socket.receiveMessages` and `sendMessages`                                       | Call `receiveBytesFrom` and `sendTo` for each datagram.                                            |
| `Gio.DBusConnection.registerSubtree`                                                  | Export each object with [`Gio.exportDBusObject`](/guide/dbus).                                     |
| `GObject.typeRegisterStatic` and `typeRegisterDynamic`                                | Register the class with [`registerClass`](/guide/subclassing).                                     |
| `Gtk.Widget.addMnemonicLabel`                                                         | Set `mnemonicWidget` on the label.                                                                 |
| `Gtk.PadController.setActionEntries`                                                  | Call `setAction` for each entry.                                                                   |
| `Pango.FontDescription.mergeStatic`                                                   | Call `merge`.                                                                                      |
| `Secret.Value.unrefToPassword`                                                        | Call `getText`.                                                                                    |
| `OSTree.Repo.traverseReachableRefs`                                                   | Call `traverseCommit` for each ref. It returns what it finds.                                      |
| `setUniform2fv`, `setUniform2iv` and the same for 3 and 4 values, of `GstGL.GLShader` | Call `setUniform2f`, `setUniform2i` and so on for each element, with a name such as `"colors[1]"`. |

It no longer generates these functions either. Delete the calls; nothing replaces them:

- `Gio.DBusInterfaceInfo.cacheBuild` and `cacheRelease`
- `GLib.Date.clear`, `GLib.Queue.freeFull` and `GLib.Tuples.destroy`
- `GLib.parseDebugString`
- `GLib.Source.new`
- `Gst.MiniObject.setQdata`
- `Pango.AttrIterator.destroy`
- Functions that need a record which an app can neither create nor receive, such as the methods of `GLib.Cond`, `GLib.Scanner` and `GstBase.ByteReader`

## Removed in 2.2

GTKX 2.2 changed and removed these APIs to fix [GHSA-cwg3-qj6g-x67g](https://github.com/gtkx-org/gtkx/security/advisories/GHSA-cwg3-qj6g-x67g) in the generated bindings and [GHSA-v3f3-r3mw-6gp4](https://github.com/gtkx-org/gtkx/security/advisories/GHSA-v3f3-r3mw-6gp4) in `@gtkx/gl`:

| API                                                                                                                                 | What to change                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GLib.Variant.parse`                                                                                                                | Pass only the type and the text. It parses the whole text.                                                                                                          |
| Functions that keep a string without copying it, such as `setStaticMetadata` of `Gst.ElementClass`                                  | Call the function that copies it, such as `setMetadata`.                                                                                                            |
| `getTexImage`                                                                                                                       | Call `getnTexImage` or `getTextureImage`, which take the destination's size.                                                                                        |
| `getCompressedTexImage`                                                                                                             | Call `getnCompressedTexImage` or `getCompressedTextureImage`, which take the destination's size.                                                                    |
| `mapBuffer`, `mapBufferRange`, `mapNamedBuffer`, `mapNamedBufferRange`, and the types `GLpointer` and `MapBufferAccessMask`         | Write and read the buffer with `bufferSubData` and `getBufferSubData`.                                                                                              |
| `drawTransformFeedback`, `drawTransformFeedbackInstanced`, `drawTransformFeedbackStream` and `drawTransformFeedbackStreamInstanced` | Call `drawArrays` or `drawArraysInstanced`. The vertex count is the result of a `TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN` query times the vertices of each primitive. |

The [GHSA-cwg3-qj6g-x67g](https://github.com/gtkx-org/gtkx/security/advisories/GHSA-cwg3-qj6g-x67g) advisory covers the other generated functions that 2.2 changed or removed for it, and what to use instead.

2.2 also made these changes:

| API                                                                                                                                           | What to change                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generated functions that take or return a bare pointer, such as `GLib.malloc`, `GObject.signalHandlerFind` and `Gdk.GLTextureBuilder.setSync` | Delete the calls; nothing replaces them.                                                                                                                   |
| The low-level exports of `@gtkx/runtime`, such as `t`, `alloc`, `read` and `write`                                                            | Use the generated bindings. To call a C library that has no GIR file, [write one](/guide/advanced-configuration#libraries-that-you-build-yourself) for it. |
| A fractional or out-of-range number written to an integer property of an object, as in `box.spacing = 2.5`, which throws a `RangeError`       | Round or clamp the number first.                                                                                                                           |

GTKX 2.2.1 no longer generates these functions:

| API                                    | What to change                                     |
| -------------------------------------- | -------------------------------------------------- |
| `Gdk.Texture.download`                 | Call `downloadBytes` of a `Gdk.TextureDownloader`. |
| `GObject.signalEmitv`                  | Call the object's `emit`.                          |
| `Gio.Application.addMainOptionEntries` | Call `addMainOption` for each option.              |
