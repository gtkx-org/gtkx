---
title: "Subclassing GObject"
description: "Register native types in TypeScript and render them through JSX."
---

# Subclassing GObject

Use React components to compose your interface. Register a subclass when a native API needs a new type, custom properties, or a virtual-function implementation. For background on the native object system, see the [GObject documentation](https://docs.gtk.org/gobject/concepts.html), and for construction order, disposal and other uncommon cases, [Advanced Subclassing](/guide/subclassing-advanced).

<span id="custom-layout-callbacks"></span>A container whose only custom behavior is measurement and allocation needs no subclass. Pass a `GtkCustomLayout` through `layoutManager` instead:

```tsx
import { AdwBin } from "@gtkx/jsx/adw";
import { GtkCustomLayout, GtkLabel } from "@gtkx/jsx/gtk";

<AdwBin
    layoutManager={
        <GtkCustomLayout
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
    <GtkLabel>Custom layout</GtkLabel>
</AdwBin>;
```

`measure` returns `[minimum, natural, minimumBaseline, naturalBaseline]`. Both `measure` and `allocate` are required; `requestMode` is optional and defaults to constant size. Rerendering with new callbacks keeps the same native layout and invalidates its measurements, so inline callbacks can read current props.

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

Use the returned class so TypeScript recognizes the registered properties and signals. Register once at module scope, before rendering instances. See the [`registerClass` reference](/reference/@gtkx/runtime/functions/registerClass) for registration options.

## Rendering a registered class

Codegen does not emit elements for application-defined classes. Create a component with `createElementComponent`, passing the props type, the registered type name and the class, then render it through JSX:

```tsx
import { GtkAdjustment, type GtkScaleProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";

type TaggedScaleProps = GtkScaleProps<TaggedScale> & { tag?: string };
const TaggedScaleElement = createElementComponent<TaggedScaleProps>(
    "ExampleTaggedScale",
    TaggedScale,
);

<TaggedScaleElement
    tag="volume"
    widthRequest={180}
    adjustment={<GtkAdjustment lower={0} upper={100} value={40} />}
/>;
```

The element inherits its parent type's props, signals and child-placement behavior.

Declared native properties are passed into construction. Construct-only props must remain unchanged while the element is mounted. Omitting a writable prop on a later render restores its ParamSpec default. <span id="initialization-order"></span>Other element props are set only after `vfuncConstructed` returns, so reading them there returns their defaults; see [Construction](/guide/subclassing-advanced#construction).

<span id="elements-that-cannot-be-children"></span>For an object that needs React ownership without native child placement, use [a portal](/guide/modals-and-portals), and add native placement rules through [custom props](/guide/jsx-elements#custom-props).

## Properties

Use `declare` for native properties. A JavaScript field initializer would shadow the native accessor. Write the `properties` object inline, without a wider annotation such as `Record<string, ParamSpec>`, so its keys stay available to `useProperty` and other typed consumers.

Property keys use camelCase; the ParamSpec uses the matching native spelling. For example, pair `displayName` with `paramSpecString("display-name", ...)`. Declare read-only and construct-only fields as `readonly`.

Typed `GObject.getProperty` and `GObject.setProperty` calls and `useProperty` infer keys from declared fields and compatible ParamSpecs. For object and boxed specs the declared field's type is trusted, so declare `color: Gdk.RGBA` for `paramSpecBoxed("color", null, null, Gdk.RGBA, ParamFlags.READWRITE)`; a field declared with another type typechecks but reads the boxed value. Use the descriptor-taking `getProperty` and `setProperty` overloads when a spec cannot preserve that inference, such as a write-only property, a `paramSpecPointer` or `paramSpecUnichar` spec, or a spec widened to plain `ParamSpec`.

<span id="overriding-an-inherited-property"></span><span id="inspecting-a-paramspec"></span><span id="binding-properties"></span>[Advanced Subclassing](/guide/subclassing-advanced#overriding-an-inherited-property) covers redeclaring a parent's property, the [`registerClass` reference](/reference/@gtkx/runtime/functions/registerClass) inspecting a ParamSpec, and [Native State](/guide/native-state#binding-properties) binding properties.

### Properties and the hooks

`useProperty`, `useSignal` and `useBindSetting` accept registered classes like any other object, typed from their declared properties and signals. See [Native State](/guide/native-state#objects-that-jsx-creates) for passing an instance that JSX created.

## Declaring signals

Declare custom signals with `withSignals` when the class emits or connects to them itself. It takes the base class and the signal specs, and the class extending it can use those names on `this`:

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

`registerClass` installs these signals on the new type. Its `signals` option declares signals too, typed on the returned class rather than inside the class body; a name declared in both places is an error. Each entry names its parameter GTypes and, when needed, its return GType, as GType values, generated classes, or generated enumerations and flags. Custom JSX components should include their signal handler props in their prop type.

Handlers receive the signal arguments; JSX handlers also receive the emitting object last. See [Props, signals and notifications](/guide/jsx-elements#props-signals-and-notifications) for handler props and the [`registerClass` reference](/reference/@gtkx/runtime/functions/registerClass) for signal options.

### Default handlers

A class method named `on<SignalName>`, such as `onCycleCompleted` for the `cycle-completed` signal above, becomes the signal's default handler, with `this` bound to the instance; a registered subclass can chain to it with `super.onCycleCompleted()`. When an inherited signal has a generated `vfunc` member, such as `Gtk.Button`'s `vfuncClicked` for `clicked`, override that instead, as in [Subclass virtual methods](#subclass-virtual-methods).

## Overriding virtual functions

### Subclass virtual methods

Implement the generated `vfunc` method with its declared signature. Use `super` to chain to the parent implementation:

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

Output parameters become return values, grouped into a tuple when there are several. Follow the [native operation's contract](https://docs.gtk.org/gtk4/vfunc.Widget.measure.html) when changing those values.

Return whole numbers where the slot takes an integer, as `vfuncMeasure` does. GJS truncates a fractional result silently; GTKX rejects it with an error that names the vfunc, such as `TypeError: PaddedLabel.vfuncMeasure returned a value its native caller cannot take: Value 99.5 is not an integer, int32 expects a whole number`. Round sizes computed from fractional values, such as Pango units divided by `Pango.SCALE`, with `Math.round`, `Math.floor` or `Math.ceil` before returning them. See [Passing integers](/guide/calling-native-apis#passing-integers).

### Draw with Cairo in `vfuncSnapshot`

A widget that draws with Cairo from its own `vfuncSnapshot` gets a context from `snapshot.appendCairo(bounds)`. Declare it with `using` so it is released once the method has drawn:

```ts
import { type ImageSurface } from "@gtkx/cairo";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { registerClass } from "@gtkx/runtime";

class CanvasBase extends Gtk.Widget {
    surface: ImageSurface | null = null;

    override vfuncSnapshot(snapshot: Gtk.Snapshot): void {
        using cr = snapshot.appendCairo(
            new Graphene.Rect().init(0, 0, this.getWidth(), this.getHeight()),
        );
        if (this.surface) {
            cr.setSourceSurface(this.surface, 0, 0);
            cr.paint();
        }
    }
}

const Canvas = registerClass(CanvasBase, { typeName: "ExampleCanvas" });
```

Without `using`, a widget that keeps drawing into `surface` grows in memory with every frame until garbage collection; [Release contexts you create](/guide/cairo#release-contexts-you-create) explains why. A `GtkDrawingArea` `drawFunc` needs no call.

<span id="disposal"></span>`vfuncDispose` may not run for an object GTK disposes after its JavaScript object was collected, so stop timers and other JavaScript-driven work where they start; see [Disposal](/guide/subclassing-advanced#disposal).

## Implementing an interface

List the generated interface value in `implements` and implement its required vfunc methods. The generated `Impl` type checks their signatures:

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
```

Write vfuncs as prototype methods, not arrow-function fields.

Every slot of an `Impl` type is optional, so TypeScript rejects `implements` on a class that fills none of them, such as a `Gtk.Scrollable` widget that only overrides the interface's adjustment and scroll-policy properties; register that class with `implements: [Gtk.Scrollable]` and leave out the `implements` clause.

The `Impl` type checks signatures; it does not establish that every required native operation has an implementation. Follow the interface's prerequisites and behavior contract. For this example, [Gio.ListModel](https://docs.gtk.org/gio/iface.ListModel.html) also requires change notifications when items change.

Registration adds the interface's public members to instances. Inside the class, declare any added member you call, such as `declare itemsChanged: Gio.ListModel["itemsChanged"];`. Use a base class whose native state agrees with the implementation you provide.

<span id="class-level-setup"></span><span id="slots-with-no-generated-member"></span><span id="delegating-gtk-editable"></span><span id="reporting-a-vfunc-error"></span><span id="adding-actions"></span><span id="gtkbuilder-and-ui-files"></span>[Advanced Subclassing](/guide/subclassing-advanced) covers class-level setup, slots with no generated member, delegating `Gtk.Editable`, reporting vfunc errors and `.ui` files, and [Actions in a registered class](/guide/actions#actions-in-a-registered-class) covers action groups.
