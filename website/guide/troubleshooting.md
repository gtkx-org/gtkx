---
title: "Troubleshooting"
description: "Fix common problems creating, generating, running, developing, testing, updating and packaging a GTKX app."
---

# Troubleshooting

For errors your app reports at runtime, see [Error Handling](/guide/error-handling).

## Creating a project

### A new release is held back on its release day {#the-create-command-finds-no-version}

<span id="a-new-gtkx-release-does-not-install"></span>On the day of a GTKX release, a package manager's release-age gate holds back the new `create-gtkx`, and the create command quietly runs an older one. pnpm 11 and newer and Yarn 4.15 and newer gate packages published within the last day by default ([`minimumReleaseAge`](https://pnpm.io/settings/dependency-resolution#minimumreleaseage), [`npmMinimalAgeGate`](https://yarnpkg.com/configuration/yarnrc#npmMinimalAgeGate)) and run the previous release, as npm does when [`min-release-age`](https://docs.npmjs.com/cli/v11/using-npm/config#min-release-age) is set. The scaffolder exempts GTKX's own packages in the project it creates (see [Release-age gates](/guide/cli#release-age-gates)), but the gate still applies to downloading the scaffolder.

Exempt GTKX for that one command. npm ignores `min-release-age-exclude` when it downloads the scaffolder, so lift its gate for the download with `--min-release-age=0`; the scaffolder's own install still applies the gate:

```bash
pnpm_config_minimum_release_age_exclude='["@gtkx/*","create-gtkx"]' \
    pnpm create gtkx@latest
npm create --min-release-age=0 gtkx@latest
YARN_NPM_PREAPPROVED_PACKAGES='@gtkx/*,create-gtkx' \
    yarn create gtkx@latest
```

Yarn releases before 4.10 refuse to run with a setting they do not know, so the scaffold writes `npmPreapprovedPackages` to `.yarnrc.yml` only when the project's Yarn is 4.10 or newer: the release its `yarnPath` or `packageManager` field selects, otherwise the Yarn running the scaffold.

A project created by `create-gtkx` 2.0.0-beta.12 or earlier has no release-age exemption for GTKX, so on the day of a release its package manager's gate holds back the new packages. [`gtkx upgrade`](/guide/updating) adds the exemption to a project that lacks it before installing. To install on a release day without upgrading, add the [entries](/guide/cli#release-age-gates) yourself, or install again a day later.

On the day of a release, the package manager's release-age gate also applies to downloading the CLI for `npx @gtkx/cli@latest upgrade`, as when [upgrading to 2.0](/guide/upgrading-to-2#run-the-upgrade-command), and the command quietly runs an older one. pnpm 11 and newer gate by default and run the previous release. npm gates only when `min-release-age` is set, and then runs the newest release older than the gate, which can be the 1.x CLI without an `upgrade` command. Exempt GTKX for that one command:

::: code-group

```bash [npm]
npx --min-release-age=0 @gtkx/cli@latest upgrade
```

```bash [pnpm]
pnpm_config_minimum_release_age_exclude='["@gtkx/*","create-gtkx"]' \
    pnpm dlx @gtkx/cli@latest upgrade
```

:::

Yarn's gate does not apply to `npx`.

### Dependency installation fails while scaffolding

The generated files remain in the project directory, but the scaffolder stops before initializing Git. Resolve the package manager's error, rerun its install command there, and run `git init` if you want the project under version control.

When the app was added to an existing [workspace](/guide/workspaces#add-an-app), the command first prints the root settings the app needs. Add them to the workspace root before installing again.

## Generating bindings

### Missing GIR file

Codegen reports that a GIR file, such as `GtkSource-5.gir`, was not found on `girPath`, or that no GIR search paths are available. Install the library's development package, which supplies its GIR file, then run `npx gtkx codegen` from the project. For libraries outside the standard directories, set [`girPath`](/guide/configuration-and-codegen#the-config-file). For `Adw-1.gir`, turn on [`future.v3UseGlitter`](/guide/configuration-and-codegen#gtk-from-glitter) or install [GTK's and libadwaita's development packages](/guide/configuration-and-codegen#gtk-from-the-system).

### Codegen stops on a linked GTKX package

Codegen writes the bindings into the `node_modules` the GTKX packages are installed in. Node resolves the imports of each GTKX package from its real location, so codegen stops with an error when a GTKX package that imports the bindings cannot reach them from there: when it is linked from another directory, as `npm link`, `pnpm link` and npm `file:` dependencies on a directory install it, or installed in an ancestor directory's `node_modules`. Install the GTKX packages with the package manager's default layout instead, from a registry or from packed tarballs.

### Native versions are too old

A call fails with `Failed to find symbol '…'`, or the generated bindings lack a widget, property or method that the docs use. With [`future.v3UseGlitter`](/guide/configuration-and-codegen#gtk-from-glitter) on, the bindings offer the API of GTK 4.22, libadwaita 1.9 and GLib 2.84, whatever the system has. Without it, compare `pkg-config --modversion gtk4 libadwaita-1` with the [minimum versions](/guide/configuration-and-codegen#gtk-from-the-system), and turn the flag on or use a distribution or development container that meets them. Installing newer npm packages does not upgrade the system's GTK or libadwaita.

## Running

### No display connection

GTK prints `Failed to open display` and the app exits. Run the app from a terminal in a graphical desktop session. In a development container, give the container access to the session's display and D-Bus; installing the libraries alone does not provide that connection. Tests run without a desktop and have a separate [headless setup](/guide/testing#setup).

A GTKX app needs a display even for `--help` and other options that exit before a window opens. The generated `@gtkx/gi/gtk` and `@gtkx/gi/adw` modules initialize GTK when they are imported, before the application parses its command line, so without a Wayland or X11 display the process prints `Failed to open display` and exits with status 1. Run command-line checks of a packaged app, such as a smoke test in a container or CI, inside a desktop session or a virtual display such as `xvfb-run`. [Commands without a display](/guide/application-lifecycle#commands-without-a-display) shows how an app offers a command that loads no GTK module.

### A shared library is missing

The app or its tests stop with `cannot open shared object file` and the name of a library, such as `libpng16.so.16`. Glitter loads some libraries from the system, which a system without a desktop can lack. Install the [system packages](/guide/getting-started#system-packages), or for a packaged app the [libraries that its package needs](/guide/deploying#runtime-and-library-requirements).

### An object lacks its class in a production build

Production builds remove unused generated classes. Import a class as a runtime value when the app needs its type registration, including when using `GObject.typeFromName`. A side-effect-only namespace import initializes the namespace but does not retain every class. Development and tests do not bundle.

An object that first reaches JavaScript through a callback GIR types only as a `GObject.Closure` loses its class in a production build unless the app references that class as a value. A type annotation is erased, so the object arrives as its nearest retained ancestor, often a plain `GObject.Object`. For example, the `invocation` that `Gio.DBusConnection.registerObjectWithClosures2` passes to a method-call handler lacks `returnValue`, and the first D-Bus call fails, although the same code works in `gtkx dev` and tests. The handlers given to `Gio.busOwnName` and other closure-typed functions behave the same way. Check the class in the handler to keep it in the bundle:

```ts
if (!(invocation instanceof Gio.DBusMethodInvocation)) {
    throw new TypeError("Expected a D-Bus method invocation");
}
```

`Gtk.ClosureExpression` callbacks follow the same rule. An `AdwComboRow` whose `expression` names the items of an `AdwEnumListModel` receives `Adw.EnumListItem` objects; without a value reference to that class, the bundle passes plain objects and `item.getValue()` throws when the row first renders:

```ts
const easingName = Gtk.ClosureExpression.new(
    GObject.TYPE_STRING,
    (item: unknown) => {
        if (!(item instanceof Adw.EnumListItem)) {
            throw new TypeError("Expected an enum list item");
        }
        return item.getName();
    },
    null,
);
```

The items of a native model that `ListItemFactory`, `useItemFactory`, `useHeaderFactory` or `useListModelItems` hands out follow the same rule when only a type argument names their class. Each reads the items as `GObject.Object`, so `ListItemFactory<Gtk.StringObject>` over a `GtkStringList` receives plain objects, and `item.getString()` throws when the first row renders. Pass the class as `itemClass` instead of the type argument, and check the item of `useHeaderFactory` with `instanceof`:

```tsx
<ListItemFactory itemClass={Gtk.StringObject} renderItem={({ item }) => <GtkLabel label={item.getString()} />} />
```

When a production build receives such an object through a closure, a list item factory or `useListModelItems` and has dropped its class or an interface it implements, it prints a warning once for that class or interface, naming what to reference and the module to import it from:

```text
[gtkx:runtime] warn AdwEnumListItem objects reach JavaScript as GObject
because the production build dropped Adw.EnumListItem, ...
```

The object is still wrapped as its nearest retained ancestor, so the warning usually comes right before the error it explains. Objects returned from typed functions, methods and properties keep at least their declared class and never trigger it, and so do the arguments of closure handlers whose types the bindings declare, such as the ready handler of `Gio.File.copyAsync`. A class that development lacks too never triggers it either: a private library class that has no generated class, or a class of a namespace the app does not load.

A type assertion is erased too, so it does not keep a more derived class than the declared one. `Gst.parseLaunch` declares a `Gst.Element`, so `(pipeline as Gst.Bin).getByName("sink")` throws `getByName is not a function` in a production build unless the app references `Gst.Bin` as a value. No warning precedes these errors. Narrow with `instanceof` instead of a cast:

```ts
const pipeline = Gst.parseLaunch(
    "videotestsrc ! videoconvert ! appsink name=sink",
);
if (!(pipeline instanceof Gst.Bin)) throw new TypeError("Expected a bin");
const sink = pipeline.getByName("sink");
```

### A property of a registered class does not update

A field such as `tag!: string` or `tag?: string` gives each instance a JavaScript property that hides the native one, so writes never reach GObject; declare native properties with `declare tag: string;` instead, as [Subclassing](/guide/subclassing#properties) shows.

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

`gtkx dev` applies most edits to the open window with Fast Refresh and keeps its state:

- Editing a module that exports only components refreshes it in place.
- Editing any other module, such as a custom hook or shared styles, refreshes the component modules that import it, directly or through other modules.
- Adding or dropping an import refreshes the edited module too, unless the import brings in a file that the app bundles.
- An edit that changes a construct-only prop builds a new element, which resets the state of the components inside it. So does each edit to a component that passes an object from `useMemo` to such a prop, because Fast Refresh runs every `useMemo` of an edited component again.
- A component that another React renderer draws refreshes only if that renderer calls `injectIntoDevTools()`, as the [scene renderer](/guide/cairo#draw-many-items-from-jsx) does. `react-dom/server` has no such call, so a component it renders to HTML keeps its old code until you also edit the module that renders it, or restart the app.
- A component whose hook calls change remounts, which resets its state and the state of the components inside it.
- An edit to a module that calls `createContext`, or to a helper it imports, creates the context again. Each provider of it then remounts what it renders, which resets the state of those components. Create the context in a module of its own, so that an edit to a component keeps their state. When a module exports a context beside components, the terminal names an export that is not a component.
- A widget keeps what its `onRealize` handler built, such as a GL area's shaders and buffers; [Manage context resources](/guide/opengl#manage-context-resources) shows how to rebuild them on each edit.
- Editing an imported stylesheet replaces its rules. Editing a module's `injectGlobal` rules adds the edited rules, while the earlier ones stay until the app restarts.

These changes restart the app and reset its state. The terminal usually names the cause first, such as `Module imports changed: <path>`. While a PO file or settings schema that you saved is broken, an edit to a source or environment file keeps the app running instead: the terminal names the broken file, and saving a fixed one restarts the app.

- an edit that reaches the entry module before a component module
- adding or dropping an import that reaches an asset, a font, a stylesheet or a settings schema, directly or through other modules
- dropping an import that names nothing, such as `import "./setup.js"`, because the effects of the module stay until the app restarts
- adding an `@import` to an imported stylesheet, or removing one
- an edit to an imported resource, icon or settings schema, a new `?font` import, or an edit to a file a [worker or forked child](/guide/workers) loaded
- removing a module or stylesheet the app loaded
- an edit that replaces the element in a construct-only prop, such as the `userContentManager` of a `WebKitWebView`
- an edit that changes the hook calls of the component that renders the application element, since the remounted application cannot register its ID again in the same process
- an edit to a module that registers a GObject type with `registerClass`, or to a helper it imports, since a type name can be registered only once per process
- an edit to `gtkx.config.ts` or a file it loads, a `tsconfig.json`, an [environment file](/guide/configuration-and-codegen#environment-files), or a GIR file the bindings were generated from
- a saved PO file or `LINGUAS` ([Internationalization](/guide/internationalization#develop-and-build))
- a lockfile change from installing or updating dependencies
- any other change that Fast Refresh cannot patch

### Timers, listeners and servers pile up after edits

Saving a module, or one it imports, evaluates it again, but the work that its earlier copy started goes on. A timer or listener started at module level therefore runs once more after each save, and a server on a fixed port fails with `EADDRINUSE`, which stops the app. A module cannot end that work itself, because `import.meta.hot` is always `undefined` under `gtkx dev`.

Start the work in an effect and end it in the cleanup, as [Ending work on unmount](/guide/application-lifecycle#ending-work-on-unmount) shows. Fast Refresh runs the cleanup before it starts the effect of the new code. Work that has already piled up ends when the app restarts.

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

Tests and `gtkx dev --headless` stop with `spawn EPERM`, and running `sway` in a shell fails with exit status 126. Fedora and Arch Linux may install Sway with the `CAP_SYS_NICE` file capability, and a rootless container that excludes that capability cannot start it. Check the container capability policy. For a disposable test container, removing the capability with `sudo setcap -r "$(command -v sway)"` allows Sway to run without it. This is a container workaround, not a desktop setup step.

### Tests stop before they start with `isolate: false`

Each test file runs in its own worker process, with a GTK runtime and display that shut down once the file's tests finish. Vitest's `isolate: false` would reuse that worker for the next file, so the run stops before any test starts when it is set. Remove the setting.

### Tests fail after `vi.resetModules()`

The GTKX plugin loads GTKX's packages through Vitest's module graph, so `vi.resetModules()` resets them along with your modules. Importing the app again afterwards would evaluate a second copy of GTKX beside the one `@gtkx/testing` uses, and GTKX throws an error naming `vi.resetModules()` instead. To give each test fresh state, create it in a function and pass it in as a prop rather than holding it at module level:

```tsx
import { rootElement } from "@gtkx/react";
import { render, screen } from "@gtkx/testing";
import { expect, it } from "vitest";
import { App } from "../src/app.js";
import { loadState } from "../src/store.js";

it("restores the saved feeds", async () => {
    await render(<App state={loadState()} />, { container: rootElement });

    expect(await screen.findByText("Planet GNOME")).toBeVisible();
});
```

Do the same in the entry point, with `<App state={loadState()} />`.

## Updating

### The CLI has no upgrade command

The CLI of 2.0.0-beta.12 and earlier releases has no `upgrade` command. Run the newer one once with `npx @gtkx/cli@latest upgrade`; on a release day, [the release-day entry](#the-create-command-finds-no-version) shows how to run it past a release-age gate.

## Packaging

### Flatpak stops at `rofiles-fuse`

If Flatpak stops while spawning `rofiles-fuse`, set `deploy.flatpak.shouldUseRofilesFuse: false` in `gtkx.config.ts` and retry. This applies to both prebuilt and source builds when the container cannot provide FUSE.

The failed build can leave a `rofiles-fuse` mount below `build/<arch>/targets/flatpak/state/rofiles/`, so GTKX cannot restore the output directory and reports "Device or resource busy". Unmount it with `fusermount3 -u <mount>` before retrying.

### Deployment refuses its output directory

If a failed deployment leaves an output directory that GTKX refuses to replace, keep it for diagnosis and choose a fresh directory, for example `npm run deploy -- --target flatpak --out build-flatpak-retry`. [`gtkx deploy`](/guide/cli#gtkx-deploy) lists the directories a deployment accepts.
