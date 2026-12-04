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

<<<<<<< HEAD
<span id="class-level-setup"></span><span id="slots-with-no-generated-member"></span><span id="delegating-gtk-editable"></span><span id="reporting-a-vfunc-error"></span><span id="adding-actions"></span><span id="gtkbuilder-and-ui-files"></span>[Advanced Subclassing](/guide/subclassing-advanced) covers class-level setup, slots with no generated member, delegating `Gtk.Editable`, reporting vfunc errors and `.ui` files, and [Actions in a registered class](/guide/actions#actions-in-a-registered-class) covers action groups.
=======
### Delegating `Gtk.Editable`

GTK's [recipe for implementing `Gtk.Editable`](https://docs.gtk.org/gtk4/iface.Editable.html#implementing-gtkeditable) wraps an inner `Gtk.Text`: return it from `vfuncGetDelegate`, call `initDelegate()` once it exists and `finishDelegate()` in `vfuncDispose`. GTKX forwards the interface's properties (`text`, `cursorPosition`, `editable`, `widthChars`, `xalign` and the rest) to the delegate automatically, as `gtk_editable_delegate_set_property` and `gtk_editable_delegate_get_property` do in C, so skip that step of the recipe. Props such as `text` and `editable` on the class's element then reach the inner field:

```ts
import * as Gtk from "@gtkx/gi/gtk";
import { callParent, registerClass } from "@gtkx/runtime";

class SearchFieldBase extends Gtk.Widget implements Gtk.EditableImpl {
    declare private delegate: Gtk.Text | null;
    declare initDelegate: Gtk.Editable["initDelegate"];
    declare finishDelegate: Gtk.Editable["finishDelegate"];

    override vfuncConstructed(): void {
        super.vfuncConstructed();
        const text = new Gtk.Text({ hexpand: true });
        text.setParent(this);
        this.delegate = text;
        this.initDelegate();
    }

    vfuncGetDelegate(): Gtk.Editable | null {
        return this.delegate;
    }

    vfuncDispose(): void {
        if (this.delegate !== null) {
            this.finishDelegate();
            this.delegate.unparent();
            this.delegate = null;
        }

        callParent(SearchField, "vfuncDispose", this);
    }
}

const SearchField = registerClass(SearchFieldBase, {
    typeName: "ExampleSearchField",
    implements: [Gtk.Editable],
    classInit(klass: Gtk.WidgetClass) {
        klass.setLayoutManagerType(Gtk.BoxLayout);
    },
});
```

Create the delegate in `vfuncConstructed`: reading or writing an editable property while `vfuncGetDelegate` returns `null` throws.

### Reporting a vfunc error

Throw from a vfunc that reports errors through `GError`. GTKX preserves a thrown `GLib.Error`, such as `new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, "Read-only")`, and converts other exceptions into a native error. A virtual function without an error channel cannot report failure that way; see [Error Handling](/guide/error-handling).

## Adding actions

A registered class that builds its own action group adds a table of actions with `addActionEntries`; see [Actions in a registered class](/guide/actions#actions-in-a-registered-class). A window or application that React renders declares its actions with the `actions` prop, as [Actions and Shortcuts](/guide/actions) shows.

## Elements that cannot be children

Express native object relationships through JSX props and supported child slots. For an object that needs React ownership without native child placement, use [a portal](/guide/modals-and-portals). Add native placement rules through [element configuration](/guide/configuration-and-codegen#advanced-customizing-elements).

## Initialization order

`vfuncConstructed` runs after native construct properties are set, while `super()` is still executing. JavaScript field initializers and the constructor body have not run yet. Other properties passed to the constructor, including element props, are set after it returns: a binding or `notify` handler connected there receives them, but reading them directly there returns their defaults. Use declared fields or native properties for state this override needs; private fields are unavailable at that point.

Objects created by native code do not run the JavaScript constructor or its field initializers. Initialize state needed by those instances in `vfuncConstructed`, chaining to the parent. Keep ordinary component setup in React.

### ⚠️ Construct properties run before field initializers

When `super()` runs, GObject writes **construct properties** (e.g., `Gtk.Scrollable`'s `hadjustment`/`vadjustment`) via the class's setters **before** any JavaScript field initializers run. If a construct property has a custom setter that writes to a private field, that private field will not yet be initialized, causing a `TypeError: Cannot write private member #field to an object whose class did not declare it`.

```ts
class CanvasBase extends Gtk.Widget {
    #hadjustment: Gtk.Adjustment | null = null;  // initializer has NOT run yet
    declare vadjustment: Gtk.Adjustment | null;

    get hadjustment(): Gtk.Adjustment | null {
        return this.#hadjustment;
    }

    set hadjustment(adjustment: Gtk.Adjustment | null) {
        this.#hadjustment = adjustment;  // throws: private field not initialized yet
    }
}

const Canvas = registerClass(CanvasBase, { typeName: "ExampleCanvas", implements: [Gtk.Scrollable] });
new Canvas();  // throws during super() before field initializers run
```

**Workarounds:**

1. **Use a public field with a default value instead of a private field with an initializer.** The field exists before `super()` runs.
   ```ts
   hadjustment: Gtk.Adjustment | null = null;  // public field, initialized before super()
   ```

2. **Guard the setter against an uninitialized private field.**
   ```ts
   set hadjustment(adjustment: Gtk.Adjustment | null) {
       if (this.#hadjustment === undefined) {
           this.#hadjustment = adjustment;
       } else {
           this.#hadjustment = adjustment;
       }
   }
   ```
   Or declare the field without an initializer and check for `undefined` in the setter.

3. **Move initialization to `vfuncConstructed`** where all construct properties are already set and the object is fully initialized.

The guide warns about private fields only for `vfuncConstructed`; this caveat applies equally to property accessors for construct properties.

## GtkBuilder and `.ui` files

GTKX applications define their interface in JSX, where signal handlers are props; port a `.ui` file or a `Gtk.Template` to JSX rather than loading it. `Gtk.Builder` can still create instances of registered classes from XML, initialized in `vfuncConstructed` as above, but `<signal>` handlers in a `.ui` file are not supported. GTKX has no built-in JavaScript `Gtk.BuilderScope` like GJS's, and a scope implemented with `registerClass` cannot return a closure from `vfuncCreateClosure`, so such a file fails to load.
