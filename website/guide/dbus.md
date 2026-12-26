---
title: "D-Bus"
description: "Call D-Bus services and export D-Bus objects from their introspection XML."
---

# D-Bus

GTKX apps use D-Bus through the generated Gio bindings, as GJS apps do. `Gio.createDBusProxy` calls an interface of a service, and `Gio.exportDBusObject` exports an object that implements one, both from the interface's introspection XML. The [GJS D-Bus guide](https://gjs.guide/guides/gio/dbus.html) explains the D-Bus concepts.

## Describing an interface

Both functions take introspection XML and the name of one interface it declares. Write the XML as a string literal, and TypeScript types the proxy's members, the implementation and the signals it emits from it:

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

## Consuming a service

`Gio.createDBusProxy` resolves with a proxy that has the interface's methods and properties. [`useProperty`](/guide/native-state#following-a-property) follows a property in a component:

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
counterPromise.catch(() => {});

type CounterButtonProps = {
    onError: (error: unknown) => void;
};

export const CounterButton = ({ onError }: CounterButtonProps) => {
    const counter = use(counterPromise);
    const value = useProperty(counter, "Value");

    return (
        <GtkButton
            label={`Count: ${value ?? "unknown"}`}
            onClicked={() =>
                counter.Increment(1, { timeoutMsec: 5_000 }).catch(onError)
            }
        />
    );
};
```

Render the button inside a [`<Suspense>`](https://react.dev/reference/react/Suspense), because `use` waits for the proxy, and an [error boundary](/guide/error-handling#react-error-boundaries), because `use` throws when D-Bus cannot start the service. The empty `catch` [lets the boundary handle that error](/guide/troubleshooting#the-app-exits-when-a-promise-read-with-use-rejects). A call fails while the service is not running, for example. It then rejects with a [`GLib.Error`](/guide/error-handling#matching-errors-by-domain-and-code), and a rejection that nothing handles [ends the app](/guide/error-handling#uncaught-exceptions).

Each D-Bus signal arrives as the detailed signal `g-signal::<name>`:

```ts
useSignal(counter, "g-signal::Changed", (_sender, _signal, parameters) => {
    const [value] = parameters.deepUnpack<"(u)">();
    onChanged(value);
});
```

## Calling D-Bus directly

`Gio.DBusConnection` and `Gio.DBusProxy` also call methods by name. Supply the expected signature as a type parameter when you unpack the reply:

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

## Exporting an object

<span id="following-props-and-state"></span>[`useDBusObject`](/reference/@gtkx/react/index/functions/useDBusObject) exports an object while a component is mounted. It takes the methods and the readable properties on each render, so they can use props and state:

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

Render the component inside the [application element](/guide/application-lifecycle#the-application-element), which registers the app on the session bus under its application ID before it renders its children. To export under another name, own it with `Gio.busOwnName` and export from its bus-acquired handler, which receives the connection.

### Without a component

`Gio.exportDBusObject` exports an object whose methods answer the calls. The returned object emits the interface's signals and property changes, and unexports the object when disposed:

```ts [src/counter-service.ts]
import * as Gio from "@gtkx/gi/gio";
import { COUNTER_XML } from "./counter-interface.js";

export const exportCounter = (
    connection: Gio.DBusConnection,
    objectPath: string,
): Disposable => {
    let value = 0;
    const counter = Gio.exportDBusObject(
        connection,
        objectPath,
        COUNTER_XML,
        "com.example.Counter",
        {
            Increment(step) {
                value += step;
                counter.emitSignal("Changed", value);
                counter.emitPropertyChanged("Value");
                return value;
            },
            get Value() {
                return value;
            },
        },
    );

    return counter;
};
```

To export such an object while a component is mounted, call `exportCounter` from an effect and dispose the export in the cleanup.

<span id="the-caller-and-file-descriptors"></span><span id="signals-to-one-client"></span>The documentation of `Gio.exportDBusObject` and `Gio.DBusImplementation`, which your editor shows, covers <span id="errors"></span>error names, the caller and file descriptors. That of the returned object's `emitSignal` covers signals to one client.

### When D-Bus starts the app

With [`deploy.isDbusActivatable`](/guide/advanced-packaging#desktop-actions), a call to the app's bus name launches the app without opening its windows. Render the component that exports the object in [`startupChildren`](/guide/application-lifecycle#when-the-app-ends), so that the object exists in every launch.

The call that launches the app still fails with `UnknownMethod`, because it arrives before the application starts. If the object must answer that call, as a GNOME Shell search provider must, export it on the session bus from the first effect of a component beside the application element:

```tsx [src/app.tsx]
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { useEffect, useState } from "react";
import { exportCounter } from "./counter-service.js";

const CounterService = () => {
    useEffect(() => {
        const connection = Gio.busGetSync(Gio.BusType.SESSION, null);
        const counter = exportCounter(connection, "/com/example/Counter");
        return () => counter[Symbol.dispose]();
    }, []);

    return null;
};

export const App = () => {
    const [isOpen, setIsOpen] = useState(true);

    return (
        <>
            <CounterService />
            <AdwApplication inactivityTimeout={30_000} onActivate={() => setIsOpen(true)}>
                {isOpen && (
                    <AdwApplicationWindow
                        title="Counter"
                        onCloseRequest={() => {
                            setIsOpen(false);
                        }}
                    />
                )}
            </AdwApplication>
        </>
    );
};
```

This app outlives its window, so `onActivate` renders the window again when the user starts the app a second time.

An app launched this way ends about ten seconds after it starts, even if it has just answered a call. To keep it running for the `inactivityTimeout` after each call, [hold the application](/guide/application-lifecycle#when-the-app-ends) while the method runs. A component beside the application element gets it from `Gio.Application.getDefault()`.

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

const describeTab = (tab: Tab) => ({
    "com.example.Tab": { Title: new Variant("s", tab.Title) },
});

export const exportTabs = (
    connection: Gio.DBusConnection,
    managerPath: string,
) => {
    const tabs = new Map<string, Tab>();
    const manager = Gio.exportDBusObject(
        connection,
        managerPath,
        MANAGER_XML,
        "org.freedesktop.DBus.ObjectManager",
        {
            GetManagedObjects: () =>
                Object.fromEntries(
                    [...tabs].map(([path, tab]) => [path, describeTab(tab)]),
                ),
        },
    );

    return (name: string, tab: Tab): Disposable => {
        const path = `${managerPath}/${name}`;
        const exported = Gio.exportDBusObject(
            connection,
            path,
            TAB_XML,
            "com.example.Tab",
            tab,
        );
        tabs.set(path, tab);
        manager.emitSignal("InterfacesAdded", path, describeTab(tab));

        return {
            [Symbol.dispose]() {
                tabs.delete(path);
                exported[Symbol.dispose]();
                manager.emitSignal("InterfacesRemoved", path, [
                    "com.example.Tab",
                ]);
            },
        };
    };
};
```

`GetManagedObjects` answers a client that connects later, and the signals tell connected clients what changed. `Gio.DBusObjectManagerClient` follows both.

## Porting from GJS

<span id="gjs-d-bus-wrappers"></span>`Gio.createDBusProxy` takes the place of GJS's `Gio.DBusProxy.makeProxyWrapper`, and `Gio.exportDBusObject` that of `Gio.DBusExportedObject.wrapJSObject`. When porting:

- Call each method by its D-Bus name, as in `await proxy.Increment(1)`. It returns a promise, and there are no `Sync`, `Remote` or `Async` variants.
- Connect to `g-signal::<name>` instead of calling `connectSignal`.
- Write a property with `setRemoteProperty` instead of assigning it.
- An exported method receives the invocation as its last argument instead of the file descriptor list, and returns a promise instead of being an `Async` method that replies itself.
- Dispose the export instead of calling `unexport()`.
- [Export the object manager's interface](#objects-that-come-and-go) yourself: `Gio.DBusObjectManagerServer` cannot announce an interface that `Gio.exportDBusObject` exports.
