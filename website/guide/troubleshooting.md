---
title: "Troubleshooting"
description: "Fix common problems creating, generating, running, developing, testing and packaging a GTKX app."
---

# Troubleshooting

For errors your app reports at runtime, see [Error Handling](/guide/error-handling).

## Creating a project

### A new release is held back on its release day {#the-create-command-finds-no-version}

<span id="a-new-gtkx-release-does-not-install"></span><span id="dependency-installation-fails-while-scaffolding"></span>On the day of a GTKX release, a package manager's [release-age gate](/guide/cli#release-age-gates) holds back the new `create-gtkx`, and the create command runs an older one without a warning. pnpm 11 and Yarn 4.15 or newer do this by default, and npm does when `min-release-age` is set. Exempt GTKX for that one command:

```bash
pnpm_config_minimum_release_age_exclude='["@gtkx/*","create-gtkx"]' \
    pnpm create gtkx@latest
npm create --min-release-age=0 gtkx@latest
YARN_NPM_PREAPPROVED_PACKAGES='@gtkx/*,create-gtkx' \
    yarn create gtkx@latest
```

<span id="updating"></span><span id="the-cli-has-no-upgrade-command"></span>The gate also applies to `npx @gtkx/cli@latest upgrade`. With npm, name the release, because npx fails with `ERESOLVE` when it has run an older CLI as `latest`, also on other days:

::: code-group

```bash [npm]
npx --min-release-age=0 @gtkx/cli@2.18.0 upgrade
```

```bash [pnpm]
pnpm_config_minimum_release_age_exclude='["@gtkx/*","create-gtkx"]' \
    pnpm dlx @gtkx/cli@latest upgrade
```

:::

### `gtkx upgrade` fails with `@gtkx/glitter` installed {#the-upgrade-fails-with-glitter-installed}

In a project on GTKX 2.11 or older, `gtkx upgrade` takes the version of `@gtkx/glitter` for a GTKX version. It stops with an error that a GTKX release `is incomplete on the registry`, or that the newest one `is older than the installed` one. Run the newest CLI instead:

::: code-group

```bash [npm]
npx @gtkx/cli@latest upgrade
```

```bash [pnpm]
pnpm dlx @gtkx/cli@latest upgrade
```

:::

## Generating bindings

### Missing GIR file

<span id="codegen-stops-on-a-linked-gtkx-package"></span>Codegen reports that a GIR file, such as `WebKit-6.0.gir`, was not found on `girPath`, or that no GIR search paths are available. Install the library's development package, which supplies its GIR file, then run `npx gtkx codegen` from the project. For libraries outside the standard directories, set [`girPath`](/guide/configuration-and-codegen#the-config-file). For `Adw-1.gir`, use [Glitter](/guide/configuration-and-codegen#gtk-from-glitter) or install [GTK's and libadwaita's development packages](/guide/configuration-and-codegen#gtk-from-the-system).

### A class is missing from Gio or GLib

`Gio.DesktopAppInfo` or `Gio.UnixInputStream` does not exist, or, in a project that [uses the system's GTK](/guide/configuration-and-codegen#gtk-from-the-system), a Unix function of GLib. Recent releases of GLib keep their Unix-only parts in libraries of their own, which GTK does not bring in. [Glitter](/guide/configuration-and-codegen#gtk-from-glitter) does the same for the parts of Gio since 50.41. Add `"GioUnix-2.0"` or `"GLibUnix-2.0"` to [`libraries`](/guide/configuration-and-codegen#the-config-file), and import from `@gtkx/gi/giounix` or `@gtkx/gi/glibunix`. The names lose their `Unix` prefix: `Gio.UnixInputStream` is `GioUnix.InputStream`, and `GLib.unixOpenPipe` is `GLibUnix.openPipe`.

### Native versions are too old

A call fails with `Failed to find symbol '…'`, or the generated bindings lack a widget, property or method that the docs use. With [Glitter](/guide/configuration-and-codegen#gtk-from-glitter), the bindings offer the API of GTK 4.22, libadwaita 1.9 and GLib 2.84, whatever the system has. Without it, compare `pkg-config --modversion gtk4 libadwaita-1` with the [minimum versions](/guide/configuration-and-codegen#gtk-from-the-system), and use Glitter, or a distribution or development container that meets them. Installing newer npm packages does not upgrade the system's GTK or libadwaita.

### A build stops with `invalid nplurals value`

`msgfmt` rejects a catalog such as `po/zh_CN.po`. Codegen creates a catalog with a placeholder `Plural-Forms` header when gettext knows no plural rule for its locale, such as `ar` or `zh_CN`. The build accepts the placeholder until you translate a plural message. Replace it with the [plural rule of the language](https://www.gnu.org/software/gettext/manual/html_node/Plural-forms.html), which for `zh_CN` is:

```po
"Plural-Forms: nplurals=1; plural=0;\n"
```

Give each plural message as many `msgstr[…]` lines as `nplurals` says.

## Running

### No display connection

GTK prints `Failed to open display` and the app exits, even for `--help`. Run the app from a terminal in a graphical desktop session. In a development container, give the container access to the session's display and D-Bus; installing the libraries alone does not provide that connection. Use a virtual display such as `xvfb-run` for checks of a packaged app in CI. [Commands without a display](/guide/command-line#commands-without-a-display) shows how an app offers a command that loads no GTK module, and tests have their own [headless setup](/guide/testing#setup).

### A shared library is missing

The app or its tests stop with `cannot open shared object file` and the name of a library, such as `libpng16.so.16`. Glitter loads some libraries from the system, which a system without a desktop can lack. Install the [system packages](/guide/getting-started#system-packages), or for a packaged app the [libraries that its package needs](/guide/deploying#runtime-and-library-requirements).

If Node.js itself reports that `libatomic.so.1` is missing, install `libatomic` on Fedora or `libatomic1` on Debian and Ubuntu.

### The app quits as it starts

The app ends at once, and `gtkx dev` reports `Application quit`. A first render without a window ends the app. Render the window first, and show a placeholder inside it while data loads. [When the app ends](/guide/application-lifecycle#when-the-app-ends) covers an app that runs without a window.

### The process stays alive after the window closes

A timer, a request or a child process that is still running keeps the process alive. `gtkx dev` prints a warning that identifies the pending work. End it in the cleanup of the effect that started it, as [Ending work on unmount](/guide/application-lifecycle#ending-work-on-unmount) shows.

A cleanup cannot end a timer that belongs to a library. TanStack Query, for example, waits on one before each retry, so a mutation with `retry: true` goes on sending requests after the app quits. Have the library start timers that do not keep the process alive, above the `new QueryClient()` of your [query provider](/guide/react-libraries#tanstack-query):

```ts
import { timeoutManager } from "@tanstack/react-query";

timeoutManager.setTimeoutProvider<NodeJS.Timeout>({
    setTimeout: (callback, delay) => {
        const timer = setTimeout(callback, delay);
        return delay > 1000 ? timer.unref() : timer;
    },
    clearTimeout,
    setInterval: (callback, delay) => setInterval(callback, delay).unref(),
    clearInterval,
});
```

Timers of up to a second still keep it alive, because TanStack's persisters wait that long before they save the last changes. If you give a persister a longer `throttleTime`, raise the limit to match.

### The app crashes when it uses `sharp` or another native addon

The process ends with a segmentation fault or an abort when an addon that contains its own copy of a library, such as GLib, calls the system's copy instead. Set [`future.v3LocalSymbols`](/reference/@gtkx/config/index/type-aliases/FutureOptions#v3localsymbols), which hides the libraries that GTKX opens from native addons. 3.0 will always hide them.

### A layer-shell window ends the app when it opens a link or a file dialog {#a-layer-shell-window-ends-the-app}

The process exits with `Lost connection to Wayland compositor` or `Error 71 (Protocol error)`, and no JavaScript error. GTK makes the window the parent of what the desktop opens, which gtk4-layer-shell does not support for its windows. Open the link yourself, without a parent, and return `true`:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";

export const DocsLink = () => (
    <GtkLabel
        useMarkup
        label='<a href="https://gtkx.dev">Docs</a>'
        onActivateLink={(uri) => {
            new Gtk.UriLauncher({ uri }).launch(null).catch(console.error);
            return true;
        }}
    />
);
```

A `GtkLinkButton` needs the same handler, and a `Gtk.FileDialog` takes `null` as its parent, as in `dialog.open(null)`.

### The app exits when a promise read with `use` rejects

The app ends with an uncaught rejection, although an [error boundary](/guide/error-handling#react-error-boundaries) surrounds the component. Node checks whether a rejected promise has a handler, which can happen before React reads the promise. Attach an empty handler before you store it, as in `promise.catch(() => {})`. The rejection still reaches `use` and the boundary.

### A handler connected outside a component stops running

The handlers of an object such as a file monitor or a D-Bus proxy stop after some seconds, without a warning. A handler does not keep its object alive, so the object is garbage-collected once no code can reach it. A module constant that nothing refers to later does not keep it either. Keep a reference where running code still finds it, such as in the function that ends the work:

```ts [src/watch-file.ts]
import * as Gio from "@gtkx/gi/gio";

export const watchFile = (path: string, onChange: () => void) => {
    const monitor = Gio.File.newForPath(path).monitorFile(
        Gio.FileMonitorFlags.NONE,
        null,
    );
    monitor.connect("changed", onChange);
    return () => {
        monitor.cancel();
    };
};
```

The monitor reports changes for as long as the caller keeps the returned function.

### A callback is skipped on a fiber

A warning says that a callback, a signal handler or a virtual function "was called on a fiber and was skipped". Some libraries, such as libdex, run work on fibers. Each fiber has a stack of its own, and JavaScript cannot run there. The library continues with an empty result, or with an error where the call can report one. Write the work as an `async` function instead of passing it to `Dex.Scheduler.spawn`.

### Timers and requests stop while a print dialog is open

`Gtk.PrintOperation.run` without `allowAsync`, `WebKit.PrintOperation.runDialog` and `GLib.MainLoop.run` run GLib's main loop themselves until they return, and Node's event loop stands still meanwhile. Set `allowAsync` on a `Gtk.PrintOperation`. For a web page's `window.print()`, handle `onPrint` and ask for the settings with `Gtk.PrintDialog`:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import type * as WebKit from "@gtkx/gi/webkit";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { useParentWindow } from "@gtkx/react";
import type { Ref } from "react";

const print = async (
    operation: WebKit.PrintOperation,
    window: Gtk.Window | null,
): Promise<void> => {
    try {
        const setup = await new Gtk.PrintDialog().setup(window);
        const settings = setup.getPrintSettings();
        const pageSetup = setup.getPageSetup();
        if (settings !== null) operation.setPrintSettings(settings);
        if (pageSetup !== null) operation.setPageSetup(pageSetup);
        operation.connect("failed", console.error);
        operation.print();
    } catch (error) {
        if (!Gtk.DialogError.isDismissal(error)) console.error(error);
    }
};

export const PageView = ({ ref }: { ref: Ref<WebKit.WebView | null> }) => {
    const parentWindow = useParentWindow();

    return (
        <WebKitWebView
            ref={ref}
            onPrint={(operation) => {
                void print(operation, parentWindow);
                return true;
            }}
        />
    );
};
```

### Requests fail behind a proxy or with a company certificate

`fetch` and `node:http` ignore the proxy of the desktop's network settings and the certificate authorities added to the system's store. Where the proxy is required, every request fails, and a server with a certificate from a company's own authority is refused with `unable to verify the first certificate`.

To trust the system's authorities, pass Node.js a flag in `deploy`, and set `NODE_USE_SYSTEM_CA=1` for `gtkx dev` and Vitest. In a Flatpak, the flag reads the store of the runtime, which lacks the authorities added to the host:

```ts
nodeFlags: ["--use-system-ca"],
```

To follow the proxy, ask GIO which one leads to your server, and give it to Node.js before the first request:

```ts [src/proxy.ts]
import * as Gio from "@gtkx/gi/gio";
import { setGlobalProxyFromEnv } from "node:http";

export const followProxy = async (url: string): Promise<void> => {
    const [proxy] = await Gio.ProxyResolver.getDefault().lookupAsync(url);

    if (proxy !== "direct://") {
        setGlobalProxyFromEnv({ HTTP_PROXY: proxy, HTTPS_PROXY: proxy });
    }
};
```

### Writing many small chunks to a GIO stream is slow

GIO runs each `writeAllAsync` call as an operation of its own, so a large file written row by row can take minutes. Join the chunks into blocks first:

```ts [src/join-chunks.ts]
export async function* joinChunks(chunks: AsyncIterable<Uint8Array>) {
    let waiting: Uint8Array[] = [];
    let size = 0;

    for await (const chunk of chunks) {
        waiting.push(chunk);
        size += chunk.length;
        if (size >= 65_536) {
            yield Buffer.concat(waiting);
            waiting = [];
            size = 0;
        }
    }

    if (size > 0) yield Buffer.concat(waiting);
}
```

Give it to `pipeline` as the stage before [`writeTo`](/guide/streams#transforming-a-file), as in `pipeline(rows, joinChunks, writeTo(output))`.

### An object lacks its class in a production build

A method is missing from an object in the built app, as in `getByName is not a function`, while the same code works under `gtkx dev` and in tests. The build keeps only the generated classes that the code uses as values. A type annotation or a cast is erased, so the object arrives as the nearest class that the build kept. Check the class with `instanceof` instead of casting:

```ts
const pipeline = Gst.parseLaunch(
    "videotestsrc ! videoconvert ! appsink name=sink",
);
if (!(pipeline instanceof Gst.Bin)) throw new TypeError("Expected a bin");
const sink = pipeline.getByName("sink");
```

For list items, pass the class as `itemClass`. Import a class as a value when only its type name appears in the code, as with `GObject.typeFromName`.

For some of these objects, the app first prints a warning that says what to reference:

```text
[gtkx:runtime] warn AdwEnumListItem objects reach JavaScript as GObject
because the production build dropped Adw.EnumListItem, ...
```

## Building the interface

### A picture in a list or a scrolled page has no height

<span id="pictures-disappear-from-a-scrolled-page"></span>GTK gives each row of a list its minimum height, and so does a `GtkScrolledWindow` to content taller than the window. A `GtkPicture` has no minimum height. Pass `vscrollPolicy={Gtk.ScrollablePolicy.NATURAL}` to the list, or, for a page, render the viewport yourself with that policy:

```tsx
<GtkScrolledWindow>
    <GtkViewport vscrollPolicy={Gtk.ScrollablePolicy.NATURAL}>
        {children}
    </GtkViewport>
</GtkScrolledWindow>
```

### A title with `&` or `<` is blank {#a-title-with-markup-characters-is-blank}

Adwaita reads the texts of its rows and groups as Pango markup, in which `AT&T` is an error. The label stays empty, and GTK logs `Failed to set text 'AT&T' from markup`. A text with tags in it loses them. Set `useMarkup={false}` on a row, a banner or a toast that shows data. The title and description of an `AdwPreferencesGroup`, and the description of an `AdwPreferencesPage` or an `AdwStatusPage`, are always markup, so escape them:

```tsx
import { markupEscapeText } from "@gtkx/gi/glib";
import { AdwActionRow, AdwPreferencesGroup } from "@gtkx/jsx/adw";

type NetworksProps = { place: string; names: string[] };

export const Networks = ({ place, names }: NetworksProps) => (
    <AdwPreferencesGroup title={markupEscapeText(place, -1)}>
        {names.map((name) => (
            <AdwActionRow key={name} title={name} useMarkup={false} />
        ))}
    </AdwPreferencesGroup>
);
```

### The page does not follow the cursor in a text view that grows

In a page that scrolls, a `GtkTextView` is as high as its text. GTK scrolls the page when the focus changes, but not while the user types or presses the arrow keys, so the cursor ends up below the edge of the window. Scroll the page after each change of the cursor position:

```tsx [src/growing-text-view.tsx]
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkTextView, type GtkTextViewProps } from "@gtkx/jsx/gtk";
import { useAfterLayout, useProperty } from "@gtkx/react";
import { useState } from "react";

const scrollToCursor = (view: Gtk.TextView): void => {
    const page = view.getAncestor(Gtk.Viewport);
    if (!view.hasFocus() || !(page instanceof Gtk.Viewport)) return;
    const buffer = view.getBuffer();
    const { y, height } = view.getIterLocation(
        buffer.getIterAtMark(buffer.getInsert()),
    );
    const [, cursor] = view.computePoint(page, new Graphene.Point({ x: 0, y }));
    const adjustment = page.getVadjustment();
    const top = (adjustment?.getValue() ?? 0) + cursor.y;
    adjustment?.clampPage(top, top + height);
};

export const GrowingTextView = (props: Omit<GtkTextViewProps, "ref">) => {
    const [view, setView] = useState<Gtk.TextView | null>(null);
    const position = useProperty(view?.getBuffer(), "cursorPosition");
    useAfterLayout(view, scrollToCursor, [position]);

    return <GtkTextView {...props} ref={setView} />;
};
```

### Tab does not leave a web page

After the last link or field of the page in a `WebKitWebView`, a hidden text view of WebKitGTK takes the focus and every further Tab. Take it out of the focus order:

```tsx [src/page-view.tsx]
import type * as WebKit from "@gtkx/gi/webkit";
import { WebKitWebView } from "@gtkx/jsx/webkit";
import { useEffect, useState } from "react";

export const PageView = ({ html }: { html: string }) => {
    const [view, setView] = useState<WebKit.WebView | null>(null);

    useEffect(() => {
        view?.getFirstChild()?.setFocusable(false);
    }, [view]);

    useEffect(() => {
        view?.loadHtml(html, null);
    }, [view, html]);

    return <WebKitWebView ref={setView} vexpand />;
};
```

### A slider saves a value for every motion of a drag

A drag of a `GtkScale` calls `onChangeValue` for every motion, so an app that saves the value there makes an undo step or a request each time. A gesture on the scale does not see the release, because the scale takes the press for itself. GTK gives the scale the style class `dragging` until the release, so show a draft until the class is gone:

```tsx [src/volume-scale.tsx]
import { GtkAdjustment, GtkScale } from "@gtkx/jsx/gtk";
import { useState } from "react";

type VolumeScaleProps = { value: number; onCommit: (value: number) => void };

export const VolumeScale = ({ value, onCommit }: VolumeScaleProps) => {
    const [draft, setDraft] = useState<number | null>(null);

    const commit = (next: number) => {
        setDraft(null);
        onCommit(next);
    };

    return (
        <GtkScale
            adjustment={
                <GtkAdjustment
                    lower={0}
                    upper={100}
                    stepIncrement={1}
                    value={draft ?? value}
                />
            }
            onChangeValue={(_scroll, next, self) => {
                if (self.hasCssClass("dragging")) setDraft(next);
                else commit(next);
                return true;
            }}
            onNotifyCssClasses={(_classes, self) => {
                if (draft !== null && !self.hasCssClass("dragging")) {
                    commit(draft);
                }
            }}
        />
    );
};
```

### The app freezes when it opens a popover at startup

In a project that uses [the system's GTK](/guide/configuration-and-codegen#gtk-from-the-system), the popover does not appear, timers stop firing and the window stops repainting. GTK blocks until the compositor answers a popup, and some compositors, such as Sway, never answer one for a window they have not shown yet. Open the popover with its [`visible` prop](/guide/modals-and-portals#popovers), which GTKX applies once the window is painted. Call `popup()` or `setVisible(true)` only from something that happens later, such as a click.

### A menu item or button stays grayed out

GTK does not find the action, or the target is not of the action's parameter type. Run the app with `GTK_DEBUG=actions` to see the reason.

### A property of a registered class does not update

A field such as `tag!: string` or `tag?: string` gives each instance a JavaScript property that hides the native one, so writes never reach GObject; declare native properties with `declare tag: string;` instead, as [Subclassing](/guide/subclassing#properties) shows.

### A nested form error does not appear

React Hook Form updates nested `errors` objects in place, so the React Compiler keeps an old result where JSX reads a message through such an object. Read the text into a variable first:

```tsx
const message = form.formState.errors.stops?.root?.message;

return message ? <GtkLabel cssClasses={["error"]} label={message} /> : null;
```

A component that loops over the object or passes it on needs the [`"use no memo"`](https://react.dev/reference/react-compiler/directives/use-no-memo) directive instead.

### A MobX observer keeps showing old data

The React Compiler caches what a component renders by the identity of the objects it reads, and MobX changes observables in place. The component renders again and shows the same content. Add the [`"use no memo"`](https://react.dev/reference/react-compiler/directives/use-no-memo) directive to each component that you pass to `observer`, as [MobX recommends](https://mobx.js.org/react-compiler.html):

```tsx
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { observer } from "mobx-react-lite";

const Names = ({ names }: { names: string[] }) => {
    "use no memo";

    return (
        <GtkBox>
            {names.map((name) => (
                <GtkLabel key={name} label={name} />
            ))}
        </GtkBox>
    );
};

export const NameList = observer(Names);
```

### A spring started from a layout effect does not move

React Spring registers the springs of a hook with the hook's `api` after the layout effects have run, so `api.start` in a layout effect does nothing for a spring that the same commit added. Call `api.start` from `useEffect` instead, or keep a `useSpringValue` and start that from the layout effect.

### A navigation guard blocks leaving a screen

React Navigation 7 depends on `use-latest-callback` 0.2, which outside a browser updates the guard's callback in a passive effect. A passive effect that leaves the screen, such as `useEffect(() => { if (sent) navigation.goBack(); }, [sent])`, and runs before that update still sees the old `preventRemove` value, so the guard blocks a leave it should allow. Version 0.3 fixes this. Until React Navigation 7 accepts it, override the version: with npm, add it to `"overrides"` in `package.json`; with Yarn, to `"resolutions"`; with pnpm, to `overrides` in `pnpm-workspace.yaml`. For npm:

```json
{
    "overrides": {
        "use-latest-callback": "^0.3.5"
    }
}
```

Otherwise, call `usePreventRemove` before the effect that leaves the screen, so its callback updates first.

## Developing

### The app restarts instead of refreshing

`gtkx dev` applies most edits to the open window with [Fast Refresh](/guide/getting-started#the-dev-loop). These changes restart the app and reset its state. The terminal prints the cause first, such as `Module imports changed: <path>`, or only the saved file, as in `File changed: <path>`:

- an edit to `gtkx.config.ts`, a `tsconfig.json`, an [environment file](/guide/configuration-and-codegen#environment-files) or a GIR file, and the end of a package install
- a saved PO file, `LINGUAS` or settings schema
- adding or dropping an import that brings in a file that the app bundles, such as an asset, a font or a stylesheet, and an edit to an imported asset or font
- an edit to a module that a worker or a child process runs
- an edit to a module that the entry module imports other than through a component
- an edit to a module that registers a class with `registerClass`, or to a helper it imports
- an edit to a module that [`elements`](/reference/@gtkx/config/index/type-aliases/ElementsOptions) in `gtkx.config.ts` names, or to a helper it imports, even when a component imports that helper too
- an edit that changes the hook calls of the component that renders the application element

### An edit resets a component's state

The window stays open, but a component starts over with new state after one of these edits:

- an edit that changes the component's hook calls
- an edit that changes a construct-only prop of an element, and each edit to a component that passes an object from `useMemo` to such a prop. The element is built again, so the components inside it start over.
- an edit to a module that calls `createContext`, or to a helper it imports, which remounts everything inside the context's providers. Create the context in a module of its own.

### A store loses its state after an edit

The window stays open, but a store of Zustand, Redux or another library is back in its initial state. Saving the module that creates the store, or a module it imports, evaluates that module again, which creates another store. The module cannot pass the state on, because `import.meta.hot` is always `undefined` under `gtkx dev`. Keep the store on `globalThis`, where the next copy of the module finds it:

```ts [src/store.ts]
import { create } from "zustand";
import { step } from "./step.js";

const createCount = () => create(() => 0);

declare global {
    var countStore: ReturnType<typeof createCount> | undefined;
}

export const useCount = (globalThis.countStore ??= createCount());
export const add = () => useCount.setState((count) => count + step);
```

Edits to the code outside `createCount` then apply at once, and an edit inside it applies when you restart the app. With Redux, call `replaceReducer` on the kept store, so that it runs the edited reducers.

### Timers, listeners and servers pile up after edits

Saving a module, or one it imports, evaluates it again, but the work that its earlier copy started goes on. A timer or listener started at module level therefore runs once more after each save, and a server on a fixed port fails with `EADDRINUSE`, which stops the app. A module cannot end that work itself, because `import.meta.hot` is always `undefined` under `gtkx dev`.

Start the work in an effect and end it in the cleanup, as [Ending work on unmount](/guide/application-lifecycle#ending-work-on-unmount) shows. Work that has already piled up ends when the app restarts.

### An edited effect goes on with its old code

In [Strict Mode](https://react.dev/reference/react/StrictMode), which new projects turn on, React does not run an effect again after an edit to its body, or to a function it calls, unless one of its dependencies changes. A timer or listener that the effect started therefore goes on with the old code until the component mounts again. Add a `// @refresh reset` comment to the module while you work on the effect. Each edit then mounts the components of the module again, with new state.

### The React Compiler reports "This value cannot be modified" {#this-value-cannot-be-modified}

The compiler leaves a component uncompiled when an event handler or effect assigns a property of a native object that the component receives through props, state or context. The component still works, but computes everything again each time it renders. Call the property's setter method instead, which writes the same value:

```tsx
import type * as Gtk from "@gtkx/gi/gtk";
import { GtkButton } from "@gtkx/jsx/gtk";

type ResetButtonProps = { adjustment: Gtk.Adjustment };

export const ResetButton = ({ adjustment }: ResetButtonProps) => (
    <GtkButton label="Reset" onClicked={() => adjustment.setValue(0)} />
);
```

With `adjustment.value = 0` in the handler, the compiler would skip `ResetButton`. For a property without a setter method, such as one that `registerClass` installs, call `setProperty` with its name.

### Attaching a debugger ends an app that uses WebKit

`node inspect -p <pid>` and the **Attach to Node Process** command of VS Code end the app with `SIGSEGV`. They send it `SIGUSR1`, which opens Node's inspector, but once the app calls into WebKit, its JavaScript engine uses that signal for its garbage collector. Give the engine another signal, here `SIGPWR`:

```bash
JSC_SIGNAL_FOR_GC=30 npx gtkx dev
```

WebKit then prints `ERROR: invalid option: JSC_SIGNAL_FOR_GC=30`, which you can ignore: the setting still works.

An app [started from VS Code](/guide/cli#breakpoints) receives no signal and needs no setting.

## Testing

### Sway does not start in a container

<span id="tests-stop-before-they-start-with-isolate-false"></span><span id="tests-fail-after-vi-resetmodules"></span>Tests and `gtkx dev --headless` stop with `spawn EPERM`, and running `sway` in a shell fails with exit status 126. Fedora and Arch Linux may install Sway with the `CAP_SYS_NICE` file capability, and a rootless container that excludes that capability cannot start it. Check the container capability policy. For a disposable test container, removing the capability with `sudo setcap -r "$(command -v sway)"` allows Sway to run without it. This is a container workaround, not a desktop setup step.

### Another program cannot read what an agent copied

An agent copies text in the app through the [MCP tools](/guide/mcp#tools), and `wl-paste` or another program reads an empty or older clipboard. A Wayland compositor gives the clipboard to an app only in answer to real input. Have the agent paste the text in the app with `{Control>}v{/Control}`, or make the copy with a real click or key press.

## Packaging

### Flatpak stops at `rofiles-fuse`

<span id="deployment-refuses-its-output-directory"></span>When the system cannot provide FUSE, the error says which option to set.

### A dependency cannot find its native addon

The app runs in its project, but the built app stops with `No native build was found for platform=linux`. Packages such as serialport search for their addon at run time through `node-gyp-build`, and the build cannot ship a file that it does not know. `node-gyp-build` also searches the `prebuilds` directory beside the running Node.js, so install the prebuild there in the package:

```ts
deploy: {
    extraFiles: {
        "lib/tasks/prebuilds/linux-x64":
            "node_modules/@serialport/bindings-cpp/prebuilds/linux-x64",
    },
},
```

`tasks` is the app's `binaryName`. pnpm creates the source directory only when `publicHoistPattern` in `pnpm-workspace.yaml` lists `@serialport/bindings-cpp`. The entry applies to packages, so `node dist/bundle.mjs` still stops.

### An executable from `bun compile` crashes at startup

The executable prints `panic: Segmentation fault` and its window never opens on a system without a GPU driver, such as a container, where GTK draws with Mesa's software drivers. These drivers generate machine code while the app runs, which Bun forbids in the executables it compiles. Have GTK draw with Cairo instead:

```bash
GSK_RENDERER=cairo ./my-app
```

An app that draws in a `GtkGLArea` crashes there with Cairo too. Run its bundle with `bun dist/bundle.mjs`.
