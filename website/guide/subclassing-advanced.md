---
title: "Advanced Subclassing"
description: "Construction order, disposal, JavaScript-valued and inherited properties, class setup, interface delegation, accessible objects, vfunc errors and asynchronous vfuncs for registered GObject classes."
---

# Advanced Subclassing

These topics extend [Subclassing GObject](/guide/subclassing) for classes that depend on construction order or disposal, redeclare inherited properties, or implement interfaces with special contracts.

## Construction

`vfuncConstructed` runs after native construct properties are set, while `super()` is still executing. JavaScript field initializers and the constructor body have not run yet. Other properties passed to the constructor, including element props, are set after it returns: a binding or `notify` handler connected there receives them, but reading them directly there returns their defaults. Use declared fields or native properties for state this override needs; private fields are unavailable at that point.

A setter that the class defines for a property also runs while `super()` executes when the constructor or the element's first render gives the property a value. The setter of a construct property, such as `Gtk.Scrollable`'s `hadjustment`, always runs there. Keep the value in a field declared with `declare`, as in `declare private current: number | undefined;`, and return the default from the getter while the field is unset. A `#private` field throws there, and a field initializer runs afterwards and overwrites the value.

Objects created by native code do not run the JavaScript constructor or its field initializers. Initialize state needed by those instances in `vfuncConstructed`, chaining to the parent. Keep ordinary component setup in React.

## Disposal

As in GJS, `vfuncDispose` runs only while the instance's JavaScript object is alive, such as after `runDispose()` or when a window is destroyed. An object released by GTK is usually disposed after its JavaScript object has been garbage-collected; GTKX then skips the override, which could no longer reach the instance's JavaScript state, and runs the parent implementation. Stop timers and other JavaScript-driven work where it is started, such as in `vfuncUnmap` or an effect cleanup, rather than relying on `vfuncDispose`. The same goes for a [default handler](/guide/subclassing#default-handlers) such as `onDestroy`. Signal handlers and emission hooks are not called for such an object either. For a widget that JavaScript never referenced, `onDestroy` receives an instance that is valid only until the handler returns.

A widget is never collected while an object it keeps holds a callback that refers to the widget, such as an event controller the constructor adds with a handler that calls `this.queueDraw()`, or an animation in a field whose target updates `this`. Every instance React mounts then stays in memory after it unmounts. In a controller's handler, reach the widget through the controller, as in `click.getWidget()`, or add the controller in `vfuncRoot` and remove it in `vfuncUnroot`. Skip an animation and clear its field in `vfuncUnmap`. Handlers connected to the widget's own signals do not keep it alive.

## Holding a JavaScript value

Declare a property with `GObject.paramSpecJsobject` when its value has no GType, such as the array a chart draws. Its element then takes the value as a prop, with no [element behavior](/guide/jsx-elements#custom-props) for an app to configure:

```tsx
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type { GtkWidgetProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";

class SparklineBase extends Gtk.Widget {
    declare values: number[] | null;
}

const Sparkline = registerClass(SparklineBase, {
    typeName: "ExampleSparkline",
    properties: { values: GObject.paramSpecJsobject("values", null, null, GObject.ParamFlags.READWRITE) },
});

const SparklineElement = createElementComponent<GtkWidgetProps<InstanceType<typeof Sparkline>>>(
    "ExampleSparkline",
    Sparkline,
);

const Week = () => <SparklineElement values={[1, 3, 2]} />;
```

The property is `null` until it is set and after a render omits the prop. It notifies when it is set to another value, not when the value changes in place, so pass a new array for new data. The value may refer to the object that holds it without keeping the object in memory.

## Overriding an inherited property

Use `GObject.ParamSpec.override("property-name", Source)` when explicitly redeclaring a property from a parent class or interface. Implemented interface properties are overridden automatically. Native reads and writes go through a getter and setter of the same camelCase name when the class defines them, as they do for declared properties. Call `this.notify()` with the property's name from such a setter: JavaScript assignments and element props call the setter directly, without the notification that `setProperty` emits, so `useProperty` and bindings would not see the change.

Some interface properties are read through a virtual function, such as `Gtk.Editable`'s `text`, which reads `vfuncGetText`. A write to such a property throws unless the class defines a getter and setter for it, because the virtual function would never see the written value.

## Class-level setup

Use `classInit` for native operations that must run during type registration, and `cssName` to set a widget subclass's CSS name. `classInit` receives the new type's class struct, typed as the class struct of the class you extend with the members of its ancestors' class structs:

```ts
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class WaveformBase extends Gtk.Widget {}

const Waveform = registerClass(WaveformBase, {
    typeName: "ExampleWaveform",
    cssName: "waveform",
    classInit(klass) {
        klass.setAccessibleRole(Gtk.AccessibleRole.IMG);
    },
});
```

Set the class struct fields that the C documentation tells a subclass to set in `class_init` the same way, such as `klass.minStartSize = 8` for a `GstTag.TagDemux` subclass.

This is type setup, not a component mount effect.

## Slots with no generated member

Use [`callParent`](/reference/@gtkx/runtime/functions/callParent) when the virtual function has no generated member, including `vfuncDispose`. The same helper can chain interface slots that TypeScript cannot resolve through `super`.

## Delegating `Gtk.Editable`

GTK's [recipe for implementing `Gtk.Editable`](https://docs.gtk.org/gtk4/iface.Editable.html#implementing-gtkeditable) wraps an inner `Gtk.Text`: return it from `vfuncGetDelegate`, call `initDelegate()` once it exists and `finishDelegate()` before you unparent it. GTKX forwards the interface's properties (`text`, `cursorPosition`, `editable`, `widthChars`, `xalign` and the rest) to the delegate automatically, as `gtk_editable_delegate_set_property` and `gtk_editable_delegate_get_property` do in C, so skip that step of the recipe. Props such as `text` and `editable` on the class's element then reach the inner field:

<<< @/figures/guide/subclassing-search-field.ts [src/search-field.ts]

Create the delegate in `vfuncConstructed`: reading or writing an editable property while `vfuncGetDelegate` returns `null` throws.

Release the delegate in `vfuncUnroot`, which runs however the widget leaves its window, rather than in `vfuncDispose`, which GTKX skips for a widget React unmounts ([Disposal](#disposal)). A child the widget does not unparent leaks, and GTK warns that the widget still has children left when it finalizes it.

## Accessible objects that are not widgets

A widget that draws its content can expose the parts of it, such as the bars of a chart, to screen readers. Give each part an object of a registered class that implements [`Gtk.Accessible`](https://docs.gtk.org/gtk4/iface.Accessible.html), and return the first one from the widget's `vfuncGetFirstAccessibleChild`:

<<< @/figures/guide/subclassing-bar-chart.tsx [src/visits-chart.tsx]

Implement every method that `Bar` implements: GTK has no default for them, and calling one that is missing ends the process. The bounds are relative to the accessible parent.

Dispose the `Gtk.ATContext` before its object goes away. Otherwise, once a screen reader has read the object, the app exits with an error status when it quits. The `vfuncDispose` override covers the objects that exist when the app quits, but GTKX skips it for an object that is collected while the app runs ([Disposal](#disposal)). Call `runDispose()` on every object you drop, as the effect's cleanup does. A widget that creates the objects itself should call it in `vfuncUnroot`.

[Role queries](/guide/testing#finding-widgets) find these objects in tests with the `as` option.

## Reporting a vfunc error

Throw from a vfunc that reports errors through `GError`. GTKX preserves a thrown `GLib.Error`, such as `new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, "Read-only")`, and converts other exceptions into a native error. The native caller may ignore the error, so outside production GTKX also prints an exception that is not a `GLib.Error`. A virtual function without an error channel cannot report failure that way; see [Error Handling](/guide/error-handling).

## Asynchronous virtual functions

With [`future.v3AsyncVfuncs`](/guide/upgrading-to-3), one method that returns a promise implements a virtual function that starts an operation, such as `acquire_async`, together with the one that finishes it:

```ts
import * as Gio from "@gtkx/gi/gio";
import { registerClass } from "@gtkx/runtime";
import { setTimeout } from "node:timers/promises";

class ServerLockBase extends Gio.Permission {
    protected override async vfuncAcquireAsync(signal: AbortSignal): Promise<boolean> {
        await setTimeout(10, undefined, { signal });
        return true;
    }
}

const ServerLock = registerClass(ServerLockBase, { typeName: "ExampleServerLock" });
```

Pass the signal to what the method awaits: it aborts when the caller cancels the operation, which then fails with `Gio.IOErrorEnum.CANCELLED` however the method settles. Any other rejection fails the operation as [a thrown error](#reporting-a-vfunc-error) does. `super.vfuncAcquireAsync(signal)` returns a promise too.

Without the flag, the method takes a `Gio.Cancellable` and a `Gio.AsyncReadyCallback` and completes a `Gio.Task`, whose result `vfuncAcquireFinish` returns.

To serve data as a `Gio.InputStream`, implement `vfuncReadAsync`, which only the flag adds, and `vfuncSkip`; `registerClass` refuses a stream that leaves either out. Resolve `vfuncReadAsync` with at most `count` bytes, and with an empty `Uint8Array` at the end. Such a stream has no synchronous `read()`, so `vfuncSkip` can throw `Gio.IOErrorEnum.NOT_SUPPORTED`.

## GtkBuilder and `.ui` files

GTKX applications define their interface in JSX, where signal handlers are props; port a `.ui` file or a `Gtk.Template` to JSX rather than loading it. `Gtk.Builder` can still create instances of registered classes from XML, initialized in `vfuncConstructed` as in [Construction](#construction). GTKX has no built-in JavaScript `Gtk.BuilderScope` like GJS's, so a `.ui` file with `<signal>` handlers loads only through a scope of your own: a class registered with `Gtk.BuilderScope` in `implements` whose `vfuncCreateClosure` returns the function for each handler name.
