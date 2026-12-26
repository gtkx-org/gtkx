---
title: "Native Values"
description: "Pass and read GTypes, GValues, byte arrays, records and text offsets."
---

# Native Values

Read [Calling Native APIs](/guide/calling-native-apis) first: it covers the values that most apps pass, such as <span id="passing-a-gtype"></span>[classes](/guide/calling-native-apis#passing-a-gtype), <span id="passing-a-gvalue"></span>[GValues](/guide/calling-native-apis#passing-a-gvalue) and <span id="passing-integers"></span>[integers](/guide/calling-native-apis#passing-integers). This page covers the native values that some libraries need beyond those.

## GTypes

A generated enumeration, flags type or error domain that is registered with GObject carries its GType as `__type__`, as classes do. Pass the object itself where a method or a JSX prop takes a GType:

```tsx
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwEnumListModel } from "@gtkx/jsx/adw";

const isEnum = GObject.typeIsA(Gtk.SortType, GObject.TYPE_ENUM);
const orders = <AdwEnumListModel enumType={Gtk.SortType} />;
```

Without [`future.v3WiderPropTypes`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3widerproptypes), a JSX prop takes only the `__type__`, as in `enumType={Gtk.SortType.__type__}`. Don't look the type up with `GObject.typeFromName`, which finds a type only once something has registered it.

## GValues

For a nullable `GObject.Value` parameter, `null` means that there is no value. To pass a null of a certain type, create a `GObject.Value` with that type and set its payload to `null`.

## Byte arrays

<span id="generated-return-values"></span>A parameter that takes bytes accepts a `Uint8Array`, a `Uint8ClampedArray`, a `number[]`, or a string, which GTKX encodes as UTF-8. A `GLib.Bytes` parameter also accepts a `Uint8Array` and copies it.

A synchronous call reads and writes the memory of a typed array, so it can fill a buffer that you pass. An asynchronous call copies the array first, so you can reuse it as soon as the call returns.

## Records

### Creating records

`new` creates a record that has a constructor of its own, as in `new GLib.VariantType("s")`, or that holds no pointer. The latter takes its fields as an object, as in `new Gdk.RGBA({ red: 1, alpha: 1 })`. Any other record, such as a `Json.ObjectIter`, has to come from a function of its library. When a C function fills such a record in memory that its caller provides, GTKX provides the memory and returns the record with the other results:

```ts
import * as Gst from "@gtkx/gi/gst";
import * as GstRtp from "@gtkx/gi/gstrtp";

const readSequence = (buffer: Gst.Buffer): number | null => {
    const [mapped, rtp] = GstRtp.RTPBuffer.map(buffer, Gst.MapFlags.READ);
    if (!mapped) {
        return null;
    }
    const sequence = rtp.getSeq();
    rtp.unmap();
    return sequence;
};
```

A record ends when you unmap it, or hand it over to a call that needs the only reference to it, such as `Gst.Toc.appendEntry`. Every later use of it throws.

### Records passed to callbacks

A record that a signal handler or callback receives is valid until the handler returns. To keep one, keep a copy, such as the one that `Gst.Caps.copy()` returns, or create a new record from its fields. A `GLib.Error` and a reference-counted record, such as `Gst.Message` or `WebKit.ScriptMessageReply`, can be kept as they are. GStreamer is stricter: a `Gst.Query`, and a buffer or other mini object that a virtual method receives without taking it over, are valid only until the call returns.

For example, to show a menu of your own for a `<select>` in a web page, copy the rectangle that the signal passes:

```tsx
<WebKitWebView
    onShowOptionMenu={(menu, { x, y, width, height }) => {
        const pointingTo = new Gdk.Rectangle({ x, y, width, height });
        setOptionMenu({ menu, pointingTo });
        return true;
    }}
/>
```

### Embedded records and unions

<span id="reading-embedded-records"></span>A field that embeds another record by value, such as `Pango.Item.analysis`, is a view of its parent's memory. It follows later changes to the parent and keeps the parent alive.

A union holds one of its members at a time, so check its tag before you read a member. `action.uri` of a `Poppler.Action` reads while `action.type` is `Poppler.ActionType.URI`, and throws otherwise.

## Text offsets

GTK, Pango and JavaScript count the same text in different units, which agree only while the text is ASCII:

- An offset or position in GTK, such as `cursorPosition` or the arguments of `selectRegion` and `getIterAtOffset`, counts Unicode characters.
- An index in a JavaScript string counts UTF-16 code units. An emoji is one character and two units.
- An index in Pango or a `Gtk.TextIter`, such as `getLineIndex`, counts UTF-8 bytes, and so does the length that some functions take beside a string.

Code that slices a string at a GTK offset therefore works with plain text and cuts in the wrong place after an emoji. Spreading a string gives its characters, so convert through them:

```ts
export const indexAtOffset = (text: string, offset: number): number =>
    [...text].slice(0, offset).join("").length;

export const offsetAtIndex = (text: string, index: number): number =>
    [...text.slice(0, index)].length;
```

`Buffer.byteLength(text.slice(0, index))` gives the index in bytes. To read the text before the cursor, ask GTK, which needs no conversion: `entry.getChars(0, entry.getPosition())`. For a length beside a string, pass `-1`, which stands for the whole string.
