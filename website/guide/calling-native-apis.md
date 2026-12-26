---
title: "Calling Native APIs"
description: "Await and cancel native operations, wait for a signal, open links and files, use the clipboard, and pass GTypes, GValues, variants and integers."
---

# Calling Native APIs

Most generated methods take and return plain JavaScript values. Operations that finish later return promises, and a few native types, such as GTypes, GValues, variants and integers, follow the rules below.

## Async operations

<span id="callback-only-methods-and-external-finish-owners"></span><span id="calls-that-run-their-own-main-loop"></span>GTKX turns a pair of native functions that start and finish an operation into one method that returns a promise. Await the method and handle failures with `try`/`catch`. The promise resolves to what the finish function returns, such as `[contents, etag]` for `loadContentsAsync`.

### Awaiting async operations

Create a file dialog through JSX and keep its instance in a callback ref. The dialog is not a widget, so [portal](/guide/modals-and-portals#createportal) it to `rootElement`. [`useParentWindow`](/reference/@gtkx/react/index/functions/useParentWindow) supplies the window it opens over:

```tsx
import type * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton, GtkFileDialog } from "@gtkx/jsx/gtk";
import { createPortal, rootElement, useParentWindow } from "@gtkx/react";
import { useState } from "react";

type OpenButtonProps = {
    onFile: (file: Gio.File) => void;
    onError: (error: unknown) => void;
};

const OpenButton = ({ onFile, onError }: OpenButtonProps) => {
    const parentWindow = useParentWindow();
    const [dialog, setDialog] = useState<Gtk.FileDialog | null>(null);

    const open = async (fileDialog: Gtk.FileDialog) => {
        try {
            onFile(await fileDialog.open(parentWindow));
        } catch (error) {
            if (Gtk.DialogError.isDismissal(error)) return;
            onError(error);
        }
    };

    return (
        <>
            {createPortal(<GtkFileDialog ref={setDialog} />, rootElement)}
            <GtkButton
                iconName="document-open-symbolic"
                tooltipText="Open"
                sensitive={dialog !== null}
                onClicked={() => {
                    if (dialog) void open(dialog);
                }}
            />
        </>
    );
};
```

`Gtk.DialogError.isDismissal` recognizes a dialog that the user dismissed. The sample ignores that outcome and reports every other failure.

### Canceling async operations

<span id="cancellation-with-gio-cancellable"></span><span id="cancelling-async-operations"></span>Pass an `AbortSignal` where a method takes its `Gio.Cancellable`, as you would pass one to `fetch`. Aborting the signal cancels the native operation, and the promise rejects with the signal's `reason`. In an effect, abort the controller in the cleanup, as [Ending work on unmount](/guide/application-lifecycle#ending-work-on-unmount) shows for `fetch`.

### Awaiting a signal

Some operations report their end through a signal instead of a promise. [`once`](/reference/@gtkx/runtime/functions/once) from `@gtkx/runtime` returns a promise of the next emission's arguments. It waits only for later emissions, so check the current state first:

```ts
import type * as Gtk from "@gtkx/gi/gtk";
import { once } from "@gtkx/runtime";

const prepared = async (stream: Gtk.MediaStream, signal: AbortSignal) => {
    if (!stream.isPrepared()) {
        await once(stream, "notify::prepared", { signal });
    }
};
```

## Opening links and files

A `GtkLinkButton` opens its `uri` in the browser by itself. To open a link or a file from your own code, such as a menu action, launch it in the user's default app:

```ts [src/open-externally.ts]
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";

export const openLink = (uri: string, parent: Gtk.Window | null) =>
    new Gtk.UriLauncher({ uri }).launch(parent);

export const openFile = (path: string, parent: Gtk.Window | null) =>
    new Gtk.FileLauncher({ file: Gio.File.newForPath(path) }).launch(parent);
```

Pass the window from `useParentWindow`, and handle failures as in [Awaiting async operations](#awaiting-async-operations). To show a file in the file manager, call `openContainingFolder` instead of `launch`.

## Copying and pasting text

Text fields copy and paste by themselves. To do it from your own code, use the clipboard of a widget, such as the button that the user clicked:

```tsx [src/components/invite-code.tsx]
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";

type InviteCodeProps = {
    code: string;
    onPaste: (code: string) => void;
    onError: (error: unknown) => void;
};

export const InviteCode = ({ code, onPaste, onError }: InviteCodeProps) => {
    const paste = async (button: Gtk.Button) => {
        try {
            const text = await button.getClipboard().readTextAsync();
            if (text !== null) onPaste(text);
        } catch (error) {
            onError(error);
        }
    };

    return (
        <GtkBox spacing={6}>
            <GtkButton
                label="Copy Code"
                onClicked={(button) => button.getClipboard().set(code)}
            />
            <GtkButton
                label="Paste Code"
                onClicked={(button) => void paste(button)}
            />
        </GtkBox>
    );
};
```

`readTextAsync` rejects when the clipboard holds no text, such as after the user copies an image. The button in [Connecting a signal](/guide/native-state#connecting-a-signal) is available only while there is text to paste.

## Passing a GType

GTKX accepts a registered class wherever a binding takes a GType:

```ts
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";

const isWidget = GObject.typeIsA(Gtk.Label, Gtk.Widget);
```

Generated classes and interfaces can be passed this way, and so can subclasses registered with `registerClass`. GTypes that bindings return or pass to signal handlers are `bigint` values. [Native Values](/guide/native-values#gtypes) covers the GTypes of enumerations.

## Passing a GValue

When a binding takes a `GObject.Value`, pass the JavaScript value and GTKX [infers its type](/reference/@gtkx/runtime/type-aliases/JsValue). For example, a `GtkDragSource` can use this `onPrepare` handler:

```ts
import * as Gdk from "@gtkx/gi/gdk";

const prepareDrag = () => Gdk.ContentProvider.newForValue("Copied text");
```

When the content needs another type, such as an enumeration, an interface or a parent class, initialize a `GObject.Value` yourself. Without [Glitter](/guide/configuration-and-codegen#gtk-from-glitter), files and textures need this too: GTK offers a file passed directly as its implementation class, `GLocalFile`, and no other app can paste it. Declare `Gio.File` instead, or `Gdk.Texture` for a texture:

```ts
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";

const fileProvider = (file: Gio.File) => {
    const value = new GObject.Value();
    value.init(Gio.File);
    value.setObject(file);

    return Gdk.ContentProvider.newForValue(value);
};
```

## GVariant values

Construct a variant with `new Variant(signature, value)` from `@gtkx/gi/glib`, and read it with the [GJS unpacking methods](https://gjs.guide/guides/glib/gvariant.html#unpacking-variants). Unlike in GJS, 64-bit integers unpack as `bigint`, which keeps their full precision.

## Passing integers

Integer parameters and properties take whole numbers within their native type's range. For any other number GTKX throws a `RangeError`, where GJS truncates a fraction silently. Round computed sizes and positions before you pass them:

```ts
import * as Pango from "@gtkx/gi/pango";

const shrinkFont = (description: Pango.FontDescription, size: number) =>
    description.setSize(Math.round(size * 0.8));
```

JSX props are the exception: GTKX truncates a number for an integer property toward zero and clamps it to the property's range, so values computed by layout code or a spring fit.

## Related guides

- <span id="generated-return-values"></span><span id="creating-records"></span><span id="records-passed-to-callbacks"></span><span id="callbacks-without-a-declared-signature"></span><span id="reading-embedded-records"></span><span id="records-a-library-keeps"></span><span id="text-offsets-and-string-lengths"></span>[Native Values](/guide/native-values) covers byte arrays, records, and text offsets.
- <span id="iterators"></span>[Text Editing](/guide/text-editing) covers text buffers and their iterators.
- <span id="passing-streams-between-gio-and-node"></span>[Streams](/guide/streams) connects GIO streams to Node.js streams.
- <span id="loading-images"></span>[Advanced Lists](/guide/advanced-lists) loads the images of a long list without blocking the window.
- [D-Bus](/guide/dbus) covers calling services and exporting objects.
- [Workers and Helper Processes](/guide/workers) moves CPU-bound work off the main thread.
