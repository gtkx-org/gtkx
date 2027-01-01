---
title: "Advanced Packaging"
description: "Run the production bundle on Bun or Deno, ship native addons and libraries, add launcher actions, and package helper commands."
---

# Advanced Packaging

These recipes extend [Deploying](/guide/deploying) for apps that run their bundle on another runtime, ship native addons or libraries, add launcher actions or ship a second command.

## Run with Bun or Deno

The GTKX CLI, development server, and tests run on Node.js, and `gtkx deploy` packages Node.js with the application.
The production build in `dist/` also runs on [Bun](https://bun.sh) and [Deno](https://deno.com):

```bash
bun dist/bundle.mjs
deno run --allow-all dist/bundle.mjs
```

### Standalone executables with Bun

`bun compile`, an experimental command of Bun 1.5, compiles the bundle and GTKX's native addon into one executable:

```bash
cd dist
bun compile ./bundle.mjs --outfile my-app
```

With [Glitter](/guide/configuration-and-codegen#gtk-from-glitter), put `dist/glitter` beside the executable, which loads GTK and libadwaita from it.

On a system without a GPU driver, the executable [crashes at startup](/guide/troubleshooting#an-executable-from-bun-compile-crashes-at-startup) unless GTK draws with Cairo.

The executable cannot read the other files `gtkx build` writes beside the bundle: `gtkx.gresource`, `assets/` and `fonts/` for imported assets, the compiled [settings schemas](/guide/settings#your-app-s-schema), the [translations](/guide/internationalization) and the application icon. An application that imports resources or fonts, or uses settings, fails to start as an executable. One that imports a file with `?url` starts without the file, and a translated one shows its source language. Run their bundles instead.

## Native libraries

### Additional native addons

Import a prebuilt `.node` file with `?url` so GTKX includes it in the package:

```ts
import { createRequire } from "node:module";
import addonPath from "../vendor/addon.node?url";

const require = createRequire(import.meta.url);
const addon = require(addonPath) as { open(path: string): unknown };
```

The build ships the shared libraries that the addon finds by a path relative to itself, as sharp's addon finds libvips
in a package beside its own. Every other library that the addon links must be installed on the system:
[Runtime and library requirements](/guide/deploying#runtime-and-library-requirements) explains how each package gets it.

Choose a prebuild matching the deployment architecture and Node.js ABI. A package that requires its own addon by a
constant path, as sharp does, needs no `?url` import: the build ships that addon too. A package that searches for its
addon at run time [needs an `extraFiles` entry](/guide/troubleshooting#a-dependency-cannot-find-its-native-addon).

For prebuilds published as one package per platform, such as `@node-rs/xxhash-linux-x64-gnu`, add that package as a
dependency and import its `.node` file.

Every package of one deployment contains the same build. When `deploy.architectures` or `--arch` selects more
than one architecture, import a prebuild for each and load the one matching `process.arch`; GTKX does not check
the architecture of imported addons.

```ts
import { createRequire } from "node:module";
import arm64Addon from
    "@node-rs/xxhash-linux-arm64-gnu/xxhash.linux-arm64-gnu.node?url";
import x64Addon from
    "@node-rs/xxhash-linux-x64-gnu/xxhash.linux-x64-gnu.node?url";

const require = createRequire(import.meta.url);
const addonPath = process.arch === "arm64" ? arm64Addon : x64Addon;
const addon = require(addonPath) as { xxh64(input: string): bigint };
```

Package managers treat a prebuild package for another CPU differently. pnpm installs it. Yarn skips it unless
`supportedArchitectures` in `.yarnrc.yml` lists that CPU. npm rejects it with `EBADPLATFORM`, also when a
[source Flatpak](/guide/deploying#publishing-on-flathub) runs `npm ci` on another architecture, so in an npm project, copy each
prebuild into the project and import it by path, as in the first example.

### Libraries of your own

To ship a library that [you build alongside the app](/guide/advanced-configuration#libraries-that-you-build-yourself),
install it beside the bundled Node.js under the name that its GIR file records, and let the dynamic linker search that
directory:

```ts
deploy: {
    extraFiles: { "lib/tasks/libtasks.so.0": "builddir/libtasks.so.0" },
    launcherEnv: { LD_LIBRARY_PATH: "$ORIGIN" },
},
```

`tasks` is the app's `binaryName`, and the linker replaces `$ORIGIN` with the directory of the running program. The
libraries that yours links are dependencies like any other.

### Libraries a Flatpak needs

The GNOME runtime ships GTK, libadwaita, GtkSourceView and WebKitGTK, but not every library that an app or its native
addons can use. Build each one that it lacks in
[`deploy.flatpak.modules`](/reference/@gtkx/config/index/type-aliases/DeployFlatpakOptions#modules), which takes the
[modules of a Flatpak manifest](https://docs.flatpak.org/en/latest/manifests.html#modules):

```ts
flatpak: {
    modules: [
        {
            name: "libspelling",
            buildsystem: "meson",
            "config-opts": ["-Ddocs=false"],
            cleanup: ["/share/gir-1.0"],
            sources: [
                {
                    type: "archive",
                    url: "https://download.gnome.org/sources/libspelling/0.4/libspelling-0.4.11.tar.xz",
                    sha256: "52e53ec3fba0f604cfd0931e26af7f7241a0d4f0208dd5574f43b3589f6d28b2",
                },
            ],
        },
    ],
},
```

A [source build](/guide/deploying#publishing-on-flathub) generates the bindings from the GIR files that the modules
install. The app does not need those files, so `cleanup` removes them from the package.

### Libraries an AppImage needs

Publish what an AppImage needs from the host alongside it: every library in `libraries` that Glitter does not have,
those that a native addon links and, without Glitter, GTK and libadwaita. An AppImage with Glitter also needs the
libraries below, which desktop installations have. A host without a desktop needs their packages, named here as on
Debian:

| Purpose          | Packages                                                                                                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js          | `libgcc-s1`, `libstdc++6`                                                                                                                                                   |
| Graphics         | `libepoxy0`, `libvulkan1`, `libegl1`, `libgles2`                                                                                                                            |
| X11 and input    | `libx11-6`, `libxi6`, `libxext6`, `libxcursor1`, `libxdamage1`, `libxfixes3`, `libxrandr2`, `libxinerama1`, `libxrender1`, `libxcb-render0`, `libxcb-shm0`, `libxkbcommon0` |
| Images and fonts | `libgdk-pixbuf-2.0-0`, `libpng16-16`, `libfontconfig1`, `fontconfig-config`, `shared-mime-info`                                                                             |
| VTE              | `libgnutls30`, `libsystemd0`                                                                                                                                                |
| libshumate       | `glib-networking`, `libsqlite3-0`, `libnghttp2-14`, `libpsl5`                                                                                                               |
| Printing, system | `libcups2`, `libmount1`, `libselinux1`, `zlib1g`                                                                                                                            |
| Icons, settings  | `hicolor-icon-theme`, `adwaita-icon-theme`, `gsettings-desktop-schemas`                                                                                                     |

Playing video also needs GStreamer 1.24 or later on the host.

## Desktop actions

[`deploy.desktopActions`](/reference/@gtkx/config/index/type-aliases/DeployOptions#desktopactions) adds entries to the
application's launcher menu:

```ts
deploy: {
    isDbusActivatable: true,
    desktopActions: { today: { name: "Today", args: ["--today"] } },
},
```

With `isDbusActivatable: true`, choosing an entry starts the application if needed and activates its `app.<id>`
action, so register an application action under each ID. An action launch does not emit `activate`, so the handler calls `activate()`, which renders the windows, or brings the open one to the front.

An AppImage has no D-Bus activation: choosing an entry runs the application with the `args` of the action instead. Read them in a [`command-line` handler](/guide/command-line#reading-arguments) that does the same as the action:

```tsx
import type * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import { AdwApplication } from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { useRef, useState } from "react";
import { MainWindow } from "./main-window.js";

export const App = () => {
    const application = useRef<Adw.Application | null>(null);
    const [view, setView] = useState("inbox");

    const showToday = () => {
        setView("today");
        application.current?.activate();
    };

    const handleCommandLine = (
        commandLine: Gio.ApplicationCommandLine,
        app: Gio.Application,
    ): number => {
        if (commandLine.getArguments().includes("--today")) setView("today");
        app.activate();
        commandLine.setExitStatus(0);
        commandLine.done();
        return 0;
    };

    return (
        <AdwApplication
            ref={application}
            flags={Gio.ApplicationFlags.HANDLES_COMMAND_LINE}
            onCommandLine={handleCommandLine}
            onActivate={(app) => app.getActiveWindow()?.present()}
            actions={<GSimpleAction name="today" onActivate={showToday} />}
        >
            <MainWindow view={view} />
        </AdwApplication>
    );
};
```

## Helper commands

An application can ship a command-line helper beside it, such as a `tally-report` command that prints the
application's data without opening a window. Build the helper into its own directory with
[`gtkx build --out`](/guide/cli#gtkx-build) before every deployment, since
`gtkx deploy` rebuilds only `dist/`:

```bash
npx gtkx build src/report.ts --out dist-report
npx gtkx deploy
```

With [Glitter](/guide/configuration-and-codegen#gtk-from-glitter), the directory of a helper that loads GTKX holds a copy
of it. The packages leave that copy out, and the helper loads the app's.

<span id="files-outside-the-prefix"></span>List the whole directory in
[`extraFiles`](/reference/@gtkx/config/index/type-aliases/DeployOptions#extrafiles), so a helper build that adds or
removes chunks needs no configuration change, along with a launcher script and the helper's dependency notices:

```ts
deploy: {
    extraFiles: {
        "lib/tally-report": "dist-report",
        "bin/tally-report": { source: "packaging/tally-report", mode: "0755" },
        "share/licenses/tally/tally-report-NOTICES":
            "dist-report/BUNDLED-NOTICES",
    },
},
```

The launcher runs the helper with the bundled Node.js runtime. Every target installs it at
`lib/<binaryName>/node` below the installation prefix, `lib/tally/node` for an application whose binary name is
`tally`, so launcher scripts can rely on that path:

```sh
#!/bin/sh
set -e
self=$(readlink -f "$0")
prefix=$(dirname "$(dirname "$self")")
export LD_LIBRARY_PATH='$ORIGIN'
exec "$prefix/lib/tally/node" "$prefix/lib/tally-report/bundle.mjs" "$@"
```

`LD_LIBRARY_PATH` lets the helper find the libraries beside the bundled Node.js, such as
[one of your own](#libraries-of-your-own).

Debian, RPM, AppImage, and prebuilt Flatpak packages then contain the helper. Inside the Flatpak sandbox, run
it with `flatpak run --command=tally-report <application ID>`. GTKX does not merge the helper's notices into the
application's, and a [source Flatpak](/guide/deploying#publishing-on-flathub) builds only the application from your repository,
so building and installing the helper there is up to you.
