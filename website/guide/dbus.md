---
title: "D-Bus"
description: "Export D-Bus objects and call D-Bus services from their introspection XML."
---

# D-Bus

GTKX apps use D-Bus through the generated Gio bindings, as GJS apps do. `Gio.exportDBusObject` exports an object that implements an interface, and `Gio.createDBusProxy` calls one, both from the interface's introspection XML, with `Variant` from `@gtkx/gi/glib` for the values. The [GJS D-Bus guide](https://gjs.guide/guides/gio/dbus.html) explains the D-Bus concepts; this page covers what is specific to GTKX.

## Describing an interface

Both helpers take introspection XML and the name of one interface it declares. Write the XML as a string literal, and TypeScript types the implementation, the signals it emits and the proxy's members from it:

```ts [src/counter-interface.ts]
export const COUNTER_XML = `<node>
  <interface name="com.example.Counter">
    <method name="Increment">
      <arg type="u" name="step" direction="in"/>
      <arg type="u" name="value" direction="out"/>
    </method>
    <property name="Value" type="u" access="read"/>
    <signal name="Changed">
      <arg type="u" name="value"/>
    </signal>
  </interface>
</node>`;
```

XML that is not a literal, such as a file read at run time, works the same way at run time, but TypeScript accepts any object as the implementation and types the proxy's members as `unknown`. The types come from a literal whose attributes are written as `name="value"` and that declares fewer than 900 members; type other XML as `string`. Arguments unpack as [`deepUnpack()`](/guide/calling-native-apis#gvariant-values) unpacks them: `ay` becomes a `Uint8Array`, `a{sv}` an object of variants, `v` stays a `Variant`, and 64-bit integers become `bigint`.

## Exporting an object

`Gio.exportDBusObject(connection, objectPath, xml, interfaceName, implementation)` exports the implementation at the path. Each method receives its `in` arguments followed by the `Gio.DBusMethodInvocation`, and returns its `out` arguments: nothing, the one value, or an array of several. It may be `async`. A client reading or writing a property reads or assigns the implementation's property of that name, so a getter and a setter can compute it. The returned object emits the interface's signals to every client with `emitSignal`, tells clients that a property changed with `emitPropertyChanged`, and unexports the object when disposed:

```ts [src/counter-service.ts]
import * as Gio from "@gtkx/gi/gio";
import { COUNTER_XML } from "./counter-interface.js";

export const exportCounter = (connection: Gio.DBusConnection, objectPath: string): Disposable => {
    let value = 0;
    const counter = Gio.exportDBusObject(connection, objectPath, COUNTER_XML, "com.example.Counter", {
        Increment(step) {
            value += step;
            counter.emitSignal("Changed", value);
            counter.emitPropertyChanged("Value");
            return value;
        },
        get Value() {
            return value;
        },
    });

    return counter;
};
```

`exportDBusObject` throws when the XML is malformed or does not declare the interface, when the interface name is invalid, and when the implementation lacks one of its methods or properties. GDBus answers calls to members the XML does not declare, and arguments of the wrong type, with the standard D-Bus errors. The export keeps the implementation until it is disposed.

Export from an effect and dispose the export in the cleanup. [`useApplication()`](/guide/native-state#the-application) returns the application, so render this component inside the [application element](/guide/application-lifecycle#the-application-element):

```tsx [src/components/counter-service.tsx]
import { useApplication } from "@gtkx/react";
import { useEffect } from "react";
import { exportCounter } from "../counter-service.js";

export const CounterService = () => {
    const application = useApplication();

    useEffect(() => {
        const connection = application.getDbusConnection();
        const objectPath = application.getDbusObjectPath();
        if (!connection || !objectPath) return;
        const counter = exportCounter(connection, objectPath);
        return () => counter[Symbol.dispose]();
    }, [application]);

    return null;
};
```

The application element registers the app on the session bus under its application ID before it renders its children, so the connection is ready when the effect runs. `getDbusObjectPath()` is the application's object path, which can hold the object or a path below it. To export under another name, own it with `Gio.busOwnName` and export from its bus-acquired handler, which receives the connection.

A method that replies with the path of an object that a component exports, such as a new session, must set the state that renders the component inside [`flushSync`](/reference/@gtkx/react/index/functions/flushSync). Otherwise, the client can receive the path before the object exists.

### Following props and state

When the values of the interface come from props or state, export the object with [`useDBusObject`](/reference/@gtkx/react/index/functions/useDBusObject) instead. It takes the methods and the readable properties on each render:

```tsx [src/components/counter-service.tsx]
import { useApplication, useDBusObject } from "@gtkx/react";
import { COUNTER_XML } from "../counter-interface.js";

type CounterServiceProps = {
    value: number;
    onValueChanged: (value: number) => void;
};

export const CounterService = ({
    value,
    onValueChanged,
}: CounterServiceProps) => {
    const application = useApplication();

    useDBusObject(
        application.getDbusConnection(),
        "/com/example/Counter",
        COUNTER_XML,
        "com.example.Counter",
        {
            Increment(step) {
                onValueChanged(value + step);
                return value + step;
            },
            Value: value,
        },
    );

    return null;
};
```

A commit that changes values reports them to clients in one `PropertiesChanged` signal. The state that a method sets is committed before the client gets the reply, so a method here needs no `flushSync`.

### When D-Bus starts the app

With [`deploy.isDbusActivatable`](/guide/advanced-packaging#desktop-actions), a call to the app's bus name launches the app [without activating it](/guide/application-lifecycle#work-without-a-window), so an object exported from the application element's children does not exist until the user opens the app. Render the component in `startupChildren` to export the object in every launch:

```tsx
<AdwApplication startupChildren={<CounterService />}>
```

The call that launches the app still fails with `UnknownMethod`, because it arrives before the application starts. If the object must answer that call, as a GNOME Shell search provider must, export it on the session bus from the first effect of a component beside the application element:

```tsx [src/app.tsx]
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { useEffect } from "react";
import { exportCounter } from "./counter-service.js";

const CounterService = () => {
    useEffect(() => {
        const connection = Gio.busGetSync(Gio.BusType.SESSION, null);
        const counter = exportCounter(connection, "/com/example/Counter");
        return () => counter[Symbol.dispose]();
    }, []);

    return null;
};

export const App = () => (
    <>
        <CounterService />
        <AdwApplication inactivityTimeout={30_000}>
            <AdwApplicationWindow title="Counter" />
        </AdwApplication>
    </>
);
```

An app launched this way ends about ten seconds after it starts, even if it has just answered a call. To keep it running for the `inactivityTimeout` after each call, hold the application while the method runs:

```ts
Increment(step) {
    const application = Gio.Application.getDefault();
    application?.hold();
    value += step;
    application?.release();
    return value;
},
```

### Without an application

An export and an owned bus name do not keep a Node process running. A service without an application element must hold the event loop with [`keepAlive`](/guide/workers#keeping-a-helper-process-alive), or it exits before a client can call it:

```ts [src/service.ts]
import * as Gio from "@gtkx/gi/gio";
import { keepAlive } from "@gtkx/runtime";
import { exportCounter } from "./counter-service.js";

keepAlive(true);

Gio.busOwnName(
    Gio.BusType.SESSION,
    "com.example.Counter",
    Gio.BusNameOwnerFlags.NONE,
    (connection) => exportCounter(connection, "/com/example/Counter"),
    null,
    () => keepAlive(false),
);
```

The last handler runs when the service loses the name or cannot get it, and lets the process end.

### Errors

A method that throws, or whose promise rejects, replies with an error. A `GLib.Error` keeps its D-Bus error name, so throw one from `Gio.DBusError.newForDbusError(name, message)` for a specific name; an error from a call to another service passes on that service's name. Any other error replies `org.freedesktop.DBus.Error.Failed` with its message. A property getter or setter that throws replies `org.freedesktop.DBus.Error.Failed` with a generic message, because GDBus takes no error from a property handler:

```ts
Increment(step) {
    if (step === 0) {
        throw Gio.DBusError.newForDbusError("com.example.Counter.Error.ZeroStep", "The step must not be zero");
    }
    value += step;
    return value;
},
```

### The caller and file descriptors

`invocation.getSender()` returns the caller's unique name. An `h` argument is an index into the file descriptors of the message. Take the descriptors with `stealFds()` and close every one, or the service keeps the caller's files open:

```ts
Read(index, invocation) {
    const descriptors = invocation.getMessage().getUnixFdList()?.stealFds() ?? [];
    try {
        return readFileSync(descriptors[index] ?? -1, "utf8");
    } finally {
        for (const descriptor of descriptors) closeSync(descriptor);
    }
},
```

A method whose `out` arguments include an `h` returns its result and a `Gio.UnixFDList` holding the descriptors as a pair:

```ts
Open() {
    return [0, Gio.UnixFDList.newFromArray([openSync(path, "r")])];
},
```

Return a new list from each call. Under [`future.v3ClosedReplyDescriptors`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3closedreplydescriptors) the service closes its descriptors once the reply is sent, so a client that closes its copy releases the lock that a descriptor stands for. Without the flag they stay open until the list is garbage collected.

### Signals to one client

`emitSignal` on the exported object reaches every client that subscribed to the signal on the bus. A client can also wait for a signal addressed to it alone, as GTK does for a portal's `Response`, and then misses one sent to everyone. Send it with the connection's `emitSignal`, which takes the client's unique name first:

```ts
Increment(step, invocation) {
    value += step;
    connection.emitSignal(
        invocation.getSender(),
        objectPath,
        "com.example.Counter",
        "Changed",
        new Variant("(u)", [value]),
    );
    return value;
},
```

### Objects that come and go

A service whose objects come and go, such as one per tab or device, announces them through `org.freedesktop.DBus.ObjectManager`. Export that interface like any other, at a path above the objects:

```ts [src/tab-service.ts]
import * as Gio from "@gtkx/gi/gio";
import { Variant } from "@gtkx/gi/glib";

const TAB_XML = `<node>
  <interface name="com.example.Tab">
    <property name="Title" type="s" access="read"/>
  </interface>
</node>`;

const MANAGER_XML = `<node>
  <interface name="org.freedesktop.DBus.ObjectManager">
    <method name="GetManagedObjects">
      <arg type="a{oa{sa{sv}}}" name="objects" direction="out"/>
    </method>
    <signal name="InterfacesAdded">
      <arg type="o" name="object"/>
      <arg type="a{sa{sv}}" name="interfaces"/>
    </signal>
    <signal name="InterfacesRemoved">
      <arg type="o" name="object"/>
      <arg type="as" name="interfaces"/>
    </signal>
  </interface>
</node>`;

type Tab = { Title: string };

const describeTab = (tab: Tab) => ({ "com.example.Tab": { Title: new Variant("s", tab.Title) } });

export const exportTabs = (connection: Gio.DBusConnection, managerPath: string) => {
    const tabs = new Map<string, Tab>();
    const manager = Gio.exportDBusObject(
        connection,
        managerPath,
        MANAGER_XML,
        "org.freedesktop.DBus.ObjectManager",
        {
            GetManagedObjects: () =>
                Object.fromEntries([...tabs].map(([path, tab]) => [path, describeTab(tab)])),
        },
    );

    return (name: string, tab: Tab): Disposable => {
        const path = `${managerPath}/${name}`;
        const exported = Gio.exportDBusObject(connection, path, TAB_XML, "com.example.Tab", tab);
        tabs.set(path, tab);
        manager.emitSignal("InterfacesAdded", path, describeTab(tab));

        return {
            [Symbol.dispose]() {
                tabs.delete(path);
                exported[Symbol.dispose]();
                manager.emitSignal("InterfacesRemoved", path, ["com.example.Tab"]);
            },
        };
    };
};
```

`GetManagedObjects` answers a client that connects later, and the signals tell connected clients what changed. `Gio.DBusObjectManagerClient` follows both.

## Consuming a service

`Gio.createDBusProxy(connection, busName, objectPath, xml, interfaceName, options)` resolves with a `Gio.DBusProxy` that has a method for each D-Bus method and a property for each readable D-Bus property. A method takes the `in` arguments and resolves with the `out` arguments, as an implementation returns them. A property reads the proxy's cached value, [`useProperty`](/guide/native-state#following-a-property) follows it in a component, and `setRemoteProperty` writes it:

```tsx [src/components/counter-button.tsx]
import * as Gio from "@gtkx/gi/gio";
import { GtkButton } from "@gtkx/jsx/gtk";
import { useProperty } from "@gtkx/react";
import { use } from "react";
import { COUNTER_XML } from "../counter-interface.js";

const createCounter = async () =>
    Gio.createDBusProxy(
        await Gio.busGet(Gio.BusType.SESSION),
        "com.example.Counter",
        "/com/example/Counter",
        COUNTER_XML,
        "com.example.Counter",
    );

const counterPromise = createCounter();

export const CounterButton = () => {
    const counter = use(counterPromise);
    const value = useProperty(counter, "Value");

    return (
        <GtkButton
            label={`Count: ${value ?? "unknown"}`}
            onClicked={() => counter.Increment(1, { timeoutMsec: 5_000 })}
        />
    );
};
```

Render the button inside a [`<Suspense>`](https://react.dev/reference/react/Suspense), because `use` waits for the proxy. The component holds the proxy while it is mounted. A proxy that no code can reach any more [loses its handlers](/guide/native-state#connecting-a-signal).

Each D-Bus signal arrives as the detailed signal `g-signal::<name>`, and its parameters unpack with the signal's signature in parentheses. `connect`, [`useSignal`](/guide/native-state#connecting-a-signal) and `once` from `@gtkx/runtime` subscribe to it as they do to any other:

```ts
useSignal(counter, "g-signal::Changed", (_sender, _signal, parameters) => {
    const [value] = parameters.deepUnpack<"(u)">();
    onChanged(value);
});
```

The last argument of a method may be an options object with the call's `flags`, its `timeoutMsec`, the `fdList` its `h` arguments index, and a `cancellable`, which may be an `AbortSignal`. A method whose `out` arguments include an `h` resolves with its result and the `Gio.UnixFDList` as a pair; take its descriptors with `stealFds()` as well.

A failed call rejects with a `GLib.Error`, and `Gio.DBusError.getRemoteError(error)` returns its D-Bus error name. A reply whose type the XML does not declare rejects as well. `createDBusProxy` throws when the XML is malformed or does not declare the interface, when the bus name, the path or the interface name is invalid, and when a D-Bus member has the name of a `Gio.DBusProxy` member, such as a method called `call`.

A proxy for a well-known name follows its owner. It can be created while the name has no owner, and then `gNameOwner` and the properties are `null` and calls fail. `notify::g-name-owner` reports when an owner leaves or arrives, and the proxy reloads the properties from the new owner. To act only on a name's owner, watch it with `Gio.busWatchName`, and to follow every object a service exports, use `Gio.DBusObjectManagerClient`.

## Calling D-Bus directly

`Gio.DBusConnection` and `Gio.DBusProxy` also call methods by name. Construct their variants with `new Variant(signature, value)` from `@gtkx/gi/glib`, as in GJS. Literal GVariant type strings determine the TypeScript input and unpacked types. For native replies, supply the expected signature as a type parameter when unpacking:

```ts
import * as Gio from "@gtkx/gi/gio";
import { Variant } from "@gtkx/gi/glib";

const getNameOwner = async (proxy: Gio.DBusProxy, name: string) => {
    const reply = await proxy.call(
        "GetNameOwner",
        new Variant("(s)", [name]),
        Gio.DBusCallFlags.NONE,
        -1,
    );
    const [owner] = reply.deepUnpack<"(s)">();
    return owner;
};
```

<span id="gvariant-packing-and-unpacking"></span>[GVariant values](/guide/calling-native-apis#gvariant-values) links the unpacking methods and covers 64-bit integers.

## Porting from GJS

<span id="gjs-d-bus-wrappers"></span>`Gio.createDBusProxy` takes the place of GJS's `Gio.DBusProxy.makeProxyWrapper`, and `Gio.exportDBusObject` that of `Gio.DBusExportedObject.wrapJSObject`. When porting:

- Await the proxy's methods: they return promises, and there are no `Sync` or `Remote` variants.
- Connect to `g-signal::<name>` instead of calling `connectSignal`.
- Write a property with `setRemoteProperty` instead of assigning it.
- An exported method receives the invocation as its last argument instead of the file descriptor list, and returns a promise instead of being an `Async` method that replies itself.
- An exported method's error that is not a `GLib.Error` replies `org.freedesktop.DBus.Error.Failed`, whatever its `name`.
- Dispose the export instead of calling `unexport()`.

Exporting objects through `Gio.DBusObjectManagerServer` is not supported: it takes `Gio.DBusInterfaceSkeleton` implementations, and JavaScript cannot supply the method table a skeleton returns, so `registerClass` refuses a subclass of that class. [Export the object manager's interface](#objects-that-come-and-go) with `Gio.exportDBusObject` instead.
