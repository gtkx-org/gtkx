---
title: "Subclassing GObject"
description: "Register native types in TypeScript, render them through JSX, and implement virtual functions and interfaces."
---

# Subclassing GObject

Use React components to compose your interface. Register a subclass when a native API needs a new type, custom properties, or a virtual-function implementation. The [GObject documentation](https://docs.gtk.org/gobject/concepts.html) explains the native object system.

## Custom layout without a subclass {#custom-layout-callbacks}

A container whose only custom behavior is measurement and allocation needs no subclass. Pass a `GtkCustomLayout` through `layoutManager` instead:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { AdwBin } from "@gtkx/jsx/adw";
import { GtkCustomLayout, GtkLabel } from "@gtkx/jsx/gtk";

<AdwBin
    layoutManager={
        <GtkCustomLayout
            requestMode={(widget) =>
                widget.getFirstChild()?.getRequestMode() ??
                Gtk.SizeRequestMode.CONSTANT_SIZE
            }
            measure={(widget, orientation, forSize) =>
                widget.getFirstChild()?.measure(orientation, forSize) ?? [
                    0, 0, -1, -1,
                ]
            }
            allocate={(widget, width, height, baseline) => {
                widget.getFirstChild()?.allocate(width, height, baseline, null);
            }}
        />
    }
>
    <GtkLabel wrap>Text that wraps in a narrow window</GtkLabel>
</AdwBin>;
```

`requestMode` lets a child that wraps get its height from its width.

## Register a class

Extend a generated GI class and pass the class declaration to `registerClass`. Choose an application-specific `typeName`; native type names share a process-wide namespace.

```ts
import { ParamFlags, paramSpecString } from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class TaggedScaleBase extends Gtk.Scale {
    declare tag: string;
}

const TaggedScale = registerClass(TaggedScaleBase, {
    typeName: "ExampleTaggedScale",
    properties: {
        tag: paramSpecString("tag", null, null, "", ParamFlags.READWRITE),
    },
});

type TaggedScale = InstanceType<typeof TaggedScale>;
```

Use the returned class so TypeScript recognizes the registered properties and signals. Register once at module scope, before rendering instances. <span id="class-level-setup"></span>The [options of `registerClass`](/reference/@gtkx/runtime/type-aliases/RegisterClassOptions) also set a widget's CSS name (`cssName`) and run native calls during registration (`classInit`).

## Rendering a registered class

Codegen does not emit elements for application-defined classes. Create a component with `createElementComponent`, then render it through JSX:

```tsx
import { GtkAdjustment, type GtkScaleProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";

const TaggedScaleElement = createElementComponent<GtkScaleProps<TaggedScale>>(
    "ExampleTaggedScale",
    TaggedScale,
);

<TaggedScaleElement
    tag="volume"
    widthRequest={180}
    adjustment={<GtkAdjustment lower={0} upper={100} value={40} />}
/>;
```

The element takes its parent type's props and the properties and signals that the registration declares.

<span id="elements-that-cannot-be-children"></span>For an object that needs React ownership without native child placement, use [a portal](/guide/modals-and-portals). Add native placement rules through [custom props](/guide/advanced-elements#custom-props).

## Properties

Use `declare` for native properties. A JavaScript field would shadow the native accessor, even without an initializer, as in `tag!: string`. Declare read-only and construct-only fields as `readonly`.

<span id="overriding-an-inherited-property"></span><span id="inspecting-a-paramspec"></span><span id="binding-properties"></span><span id="properties-and-the-hooks"></span>The [`properties` option](/reference/@gtkx/runtime/type-aliases/RegisterClassOptions#properties) describes getters and setters of your own, and inherited properties.

### Holding a JavaScript value

Declare a property with `GObject.paramSpecJsobject` when its value has no GType, such as the array a chart draws. The class's element then takes the value as a prop:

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
    properties: {
        values: GObject.paramSpecJsobject(
            "values",
            null,
            null,
            GObject.ParamFlags.READWRITE,
        ),
    },
});

type Sparkline = InstanceType<typeof Sparkline>;

const SparklineElement = createElementComponent<GtkWidgetProps<Sparkline>>(
    "ExampleSparkline",
    Sparkline,
);

const Week = () => <SparklineElement values={[1, 3, 2]} />;
```

Pass a new array for new data.

## Declaring signals

Declare custom signals with `withSignals` when the class emits or connects to them itself:

```ts
import * as GObject from "@gtkx/gi/gobject";
import { registerClass, withSignals } from "@gtkx/runtime";

class CounterBase extends withSignals(GObject.Object, {
    "cycle-completed": { paramTypes: [GObject.TYPE_INT] },
}) {
    complete(cycles: number): void {
        this.emit("cycle-completed", cycles);
    }
}

const Counter = registerClass(CounterBase, { typeName: "ExampleCounter" });
```

`registerClass` installs these signals on the new type. <span id="default-handlers"></span>Its [`signals` option](/reference/@gtkx/runtime/type-aliases/RegisterClassOptions#signals) describes default handlers.

## Overriding virtual functions

<span id="subclass-virtual-methods"></span>Implement the generated `vfunc` method with its declared signature. Use `super` to chain to the parent implementation:

```ts
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class PaddedLabel extends Gtk.Label {
    override vfuncMeasure(
        orientation: Gtk.Orientation,
        forSize: number,
    ): [number, number, number, number] {
        const [minimum, natural, minimumBaseline, naturalBaseline] =
            super.vfuncMeasure(orientation, forSize);

        return [minimum + 10, natural + 10, minimumBaseline, naturalBaseline];
    }
}

registerClass(PaddedLabel, { typeName: "ExamplePaddedLabel" });
```

Output parameters become return values, grouped into a tuple when there are several. Follow the [native operation's contract](https://docs.gtk.org/gtk4/vfunc.Widget.measure.html) when changing those values, and return [whole numbers](/guide/calling-native-apis#passing-integers) where the slot takes an integer. A direct `Gtk.Widget` subclass whose height depends on its width must also override `vfuncGetRequestMode`.

<span id="slots-with-no-generated-member"></span>When `super` has no member for a slot, such as `vfuncDispose`, chain with [`callParent`](/reference/@gtkx/runtime/functions/callParent).

<span id="draw-with-cairo-in-vfuncsnapshot"></span>[Draw in a registered widget](/guide/cairo#draw-in-a-registered-widget) shows a `vfuncSnapshot` that draws with Cairo.

### Reporting a vfunc error

Throw from a vfunc that reports errors through `GError`. GTKX preserves a thrown `GLib.Error`, such as `new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, "Read-only")`. An exception from any other vfunc is an [uncaught exception](/guide/error-handling#uncaught-exceptions).

### Asynchronous virtual functions

With [`future.v3AsyncVfuncs`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3asyncvfuncs), one method that returns a promise implements a virtual function that starts an operation, such as `acquire_async`, together with the one that finishes it:

```ts
import * as Gio from "@gtkx/gi/gio";
import { registerClass } from "@gtkx/runtime";
import { setTimeout } from "node:timers/promises";

class ServerLockBase extends Gio.Permission {
    protected override async vfuncAcquireAsync(
        signal: AbortSignal,
    ): Promise<boolean> {
        await setTimeout(10, undefined, { signal });
        return true;
    }
}

const ServerLock = registerClass(ServerLockBase, {
    typeName: "ExampleServerLock",
});
```

Pass the signal to what the method awaits. It aborts when the caller cancels the operation.

To serve data as a `Gio.InputStream`, implement `vfuncReadAsync` and `vfuncSkip`, as the flag's reference describes. A `Gdk.ContentProvider` subclass must close the stream in `vfuncWriteMimeTypeAsync` once it has written the data, or the app that reads the data waits.

## Construction

<span id="initialization-order"></span>`vfuncConstructed` runs while `super()` is still executing. JavaScript field initializers and the constructor body have not run yet, and element props are set after it returns. Keep the state that this override needs in native properties or in fields declared with `declare`.

Objects that native code creates never run the JavaScript constructor or its field initializers. Initialize the state that those instances need in `vfuncConstructed`, and chain to the parent.

## Disposal

GTKX skips `vfuncDispose` once the instance's JavaScript object has been collected, which is usual for a widget that React unmounted. Stop timers in `vfuncUnmap` or in an effect cleanup instead.

A widget is never collected while an object it keeps holds a callback that refers to the widget, such as an event controller whose handler calls `this.queueDraw()`. Every instance that React mounts then stays in memory after it unmounts. In a controller's handler, reach the widget through the controller, as in `click.getWidget()`.

## Adding actions

A registered class that builds its own action group, such as a widget with a context menu, adds a table of actions with `addActionEntries`. The callbacks refer to the widget, so insert the group in `vfuncRoot` and remove it in `vfuncUnroot`, or the widget stays in memory:

```ts
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class ChartBase extends Gtk.Widget {
    depth = 5;

    override vfuncRoot(): void {
        super.vfuncRoot();
        const actions = new Gio.SimpleActionGroup();
        actions.addActionEntries([
            { name: "zoom-in", activate: () => this.setDepth(this.depth - 1) },
            {
                name: "set-depth",
                parameterType: "i",
                activate: (_action, depth) =>
                    this.setDepth(depth?.getInt32() ?? 5),
            },
        ]);
        this.insertActionGroup("chart", actions);
    }

    override vfuncUnroot(): void {
        this.insertActionGroup("chart", null);
        super.vfuncUnroot();
    }

    setDepth(depth: number): void {
        this.depth = Math.max(1, depth);
        this.queueDraw();
    }
}

export const Chart = registerClass(ChartBase, { typeName: "ExampleChart" });
```

A menu item with the action `chart.zoom-in` then activates the first entry.

## Implementing an interface

List the generated interface in `implements` and implement its required vfuncs as prototype methods, not arrow-function fields. The generated `Impl` type checks their signatures:

```ts
import * as Gio from "@gtkx/gi/gio";
import { Object, TYPE_OBJECT } from "@gtkx/gi/gobject";
import { registerClass } from "@gtkx/runtime";

class LevelStoreBase extends Object implements Gio.ListModelImpl {
    rows: Object[] = [];

    vfuncGetItemType(): bigint {
        return TYPE_OBJECT;
    }

    vfuncGetNItems(): number {
        return this.rows.length;
    }

    vfuncGetItem(position: number): Object | null {
        return this.rows[position] ?? null;
    }
}

const LevelStore = registerClass(LevelStoreBase, {
    typeName: "ExampleLevelStore",
    implements: [Gio.ListModel],
});

type LevelStore = InstanceType<typeof LevelStore>;
```

The `Impl` type does not check that every required operation has an implementation, and calling one that has none can end the process. [`Gio.ListModel`](https://docs.gtk.org/gio/iface.ListModel.html) also requires change notifications when items change.

Registration adds the interface's public members to instances. Inside the class, declare any added member you call, such as `declare itemsChanged: Gio.ListModel["itemsChanged"];`.

## Delegating `Gtk.Editable`

GTK's [recipe for implementing `Gtk.Editable`](https://docs.gtk.org/gtk4/iface.Editable.html#implementing-gtkeditable) wraps an inner `Gtk.Text`: return it from `vfuncGetDelegate`, call `initDelegate()` once it exists and `finishDelegate()` before you unparent it. GTKX forwards the interface's properties to the delegate, so skip that step of the recipe. Props such as `text` and `editable` on the class's element then reach the inner field:

<<< @/figures/guide/subclassing-search-field.ts [src/search-field.ts]

Release the delegate in `vfuncUnroot`, which runs however the widget leaves its window, rather than in `vfuncDispose`, which GTKX can skip ([Disposal](#disposal)).

## Accessible objects that are not widgets

A widget that draws its content can expose the parts of it, such as the bars of a chart, to screen readers. Give each part an object of a registered class that implements [`Gtk.Accessible`](https://docs.gtk.org/gtk4/iface.Accessible.html), and return the first one from the widget's `vfuncGetFirstAccessibleChild`:

<<< @/figures/guide/subclassing-bar-chart.tsx [src/visits-chart.tsx]

Implement every method that `Bar` implements: GTK has no default for them, and calling one that is missing ends the process.

Dispose the `Gtk.ATContext` before its object goes away. Otherwise, once a screen reader has read the object, the app exits with an error status when it quits. Call `runDispose()` on every object you drop, as the effect's cleanup does.

[Role queries](/guide/testing#finding-widgets) find these objects in tests with the `as` option.

## GtkBuilder and `.ui` files

Port a `.ui` file or a `Gtk.Template` to JSX rather than loading it. GTKX has no JavaScript `Gtk.BuilderScope`, so a `.ui` file with `<signal>` handlers does not load.
