---
description: "Package a GTKX application as a Flatpak, Debian package, RPM, or AppImage."
---

# Deploying

`gtkx deploy` builds your application and packages it for Linux. GTKX generates the launcher, desktop entry,
AppStream metadata, and package manifests from `gtkx.config.ts`.

## Configure your application

GTKX reads the application's name, summary, version, developer, license, and homepage from the `name`,
`description`, `version`, `author`, `license`, and `homepage` fields of `package.json`, unless `deploy` sets them:

```ts
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.Tasks",
    applicationIcon: "data/icons",
    deploy: {
        summary: "Manage your tasks and to-dos",
        categories: ["Office"],
    },
});
```

Without a `deploy` block, the command stops and suggests a starter configuration. The
[configuration API reference](/reference/@gtkx/config/) describes the packaging settings.

GTKX sets the program name to the last segment of the production application ID, or of the
`gtkx.translationDomain` that `package.json` declares, before the entry module runs,
as GJS does before an app's code. `--help` prints it as the usage line, and GTK's X11 backend uses it as the
window class, even when a library such as GStreamer initializes while the app's modules load. The desktop entry
names that class as `StartupWMClass`, so that docks match the windows to the launcher. To choose another name, call
`GLib.setPrgname()` before the application starts, and set `StartupWMClass` to it in `deploy.desktopEntry`.

### Application icons

The example expects an icon such as `data/icons/hicolor/scalable/apps/com.example.Tasks.svg`. A theme
directory must contain an application icon named after `applicationId` under `hicolor/<size>/apps`.

Deployment requires an icon.

Theme directories are copied in full. Keep icons imported with [`?icon`](/guide/assets#icons) elsewhere,
since the app bundles them itself. Keep development icons in a separate directory and select it with a
[`$development` override](/guide/configuration-and-codegen#every-option).

## Choose a target

| Target     | Package                                | Use                                          |
| ---------- | -------------------------------------- | -------------------------------------------- |
| `flatpak`  | `.flatpak` bundle and local repository | A sandboxed application with a GNOME runtime |
| `deb`      | `.deb`                                 | Debian, Ubuntu, and derivatives              |
| `rpm`      | `.rpm`                                 | Fedora and other RPM distributions           |
| `appimage` | `.AppImage`                            | A downloadable executable file               |

Set `deploy.targets` for the project's usual formats, or override them for one run with [`--target`](/guide/cli#gtkx-deploy):

```bash
gtkx deploy --target deb,rpm
```

### Build tools

Every deployment needs `desktop-file-validate` and `appstreamcli`. Downloaded archives need `tar` and `xz`;
applications with translation catalogs also need GNU gettext. See [Internationalization](/guide/internationalization)
for the catalog workflow.

Flatpak needs `flatpak` and either `flatpak-builder` or the `org.flatpak.Builder` Flatpak. AppImage needs
`file` and the libatomic library, which the AppImage carries for Node.js. GTKX downloads and verifies `nfpm` for
Debian/RPM packaging and `appimagetool` for AppImage packaging. To build packages in CI, see
[Continuous integration](/guide/testing#continuous-integration).

Flatpak builds install the GNOME runtime and SDK from a remote named `flathub` in your user installation; a
system-wide `flathub` remote is not used. Add it once:

```bash
flatpak remote-add --user --if-not-exists flathub \
    https://dl.flathub.org/repo/flathub.flatpakrepo
```

## Preview and build

From a scaffolded project on Fedora, preview an RPM:

```bash
npm run deploy -- --target rpm --print-manifests
```

With pnpm, run `pnpm run deploy --target rpm --print-manifests`; `pnpm deploy` is pnpm's built-in command and does not run the script.

Use `--target deb` on Debian or Ubuntu. The preview builds and stages the application with its Node.js runtime, writes
the generated metadata to `build/<arch>/metadata/` and the package manifests to `build/<arch>/targets/`, and stops
before creating packages.

GTKX validates the desktop entry and AppStream metadata. AppStream errors and unsupported tags fail every
target. Other AppStream warnings are fatal when source-mode Flatpak is selected, including previews.
Prebuilt Flatpak, Debian, RPM, and AppImage deployments report them and continue.

Remove [`--print-manifests`](/guide/cli#gtkx-deploy) to build the package:

```bash
npm run deploy -- --target rpm
```

The finished package is under `build/out`. Install it on a compatible system and open the application from
the desktop launcher to check the packaged build. Even `--help` needs a display, so run command-line smoke tests
in a desktop session or a virtual display; see [No display connection](/guide/troubleshooting#no-display-connection).

### Production build output

`gtkx build` writes the production build to `dist/`. To package an existing build:

```bash
gtkx build
gtkx deploy --skip-build
```

Keep `dist/gtkx-schemas.json` beside the bundle: it records the build's entry,
configuration, imported schemas, and dependency notices. Deployment rejects a build of another entry, such as a
helper built without `--out`, a different production configuration, or an older metadata format; rebuild to update
it. Changes to the `deploy` block alone do not need a rebuild. Generated bundles contain their JavaScript dependencies. Unresolved package imports fail the build, and so does code of your own that loads a file beside its module that the build does not emit.

The build prints a warning instead for what it leaves out of a dependency's code: a file the dependency loads by its own path, such as pino's worker for a transport, or by a path it builds at run time, such as moment's locales. It also warns about a package or [native addon](/guide/advanced-packaging#additional-native-addons) that code loads inside a `try` block. The app starts without them if the code has a fallback, so run `node dist/bundle.mjs` and use the features that a warning names before you publish the package.

`dist/bundle.mjs` turns on Node.js's [compile cache](https://nodejs.org/api/module.html#module-compile-cache) before it loads the app, so later starts skip compiling its JavaScript. It keeps the cache in the system's temporary directory unless `NODE_COMPILE_CACHE` names another, and `NODE_DISABLE_COMPILE_CACHE=1` turns it off.

### Child processes

`gtkx build` bundles a child process that the app starts with [`fork`](/guide/workers#child-processes), and only that way. For a service that keeps running after the app exits, detach the child and close the channel that `fork` opens to it:

```ts
import { fork } from "node:child_process";

const service = fork(new URL("./service.ts", import.meta.url), {
    detached: true,
    stdio: ["ignore", "inherit", "inherit", "ipc"],
});
service.disconnect();
service.unref();
```

To collect what a child prints, as `execFile` does, pipe its standard output:

```ts
import { fork } from "node:child_process";
import { text } from "node:stream/consumers";

const report = fork(new URL("./report.ts", import.meta.url), {
    stdio: ["ignore", "pipe", "inherit", "ipc"],
});

if (report.stdout !== null) {
    showReport(await text(report.stdout));
}
```

### Architectures

Deployment uses the host architecture unless `deploy.architectures` or [`--arch`](/guide/cli#gtkx-deploy) selects `x64`, `arm64`, or both:

```bash
gtkx deploy --target deb,rpm --arch x64,arm64
```

Only Debian and RPM packages support cross-building. Flatpak and AppImage must be built on their target
architecture. Cross-building also requires the default `deploy.node.source: "download"`; GTKX obtains the
matching Node.js runtime and native addon.

## Runtime and library requirements

For prebuilt deployments, GTKX bundles Node.js with the application. See [DeployNodeOptions](/reference/@gtkx/config/index/type-aliases/DeployNodeOptions).

With [`future.v3UseGlitter`](/guide/configuration-and-codegen#gtk-from-glitter) on, every package also carries Glitter in
`lib/<binaryName>/glitter`, and the app always runs on that GTK and libadwaita. Glitter adds about 45 MB to the
installed application and between 15 and 20 MB to a Debian package, an RPM or an AppImage. Without the flag, GTK and
libadwaita come from the host system or the Flatpak runtime.

Other native libraries, such as GtkSourceView, come from the host system or the Flatpak runtime either way. Generated
GTKX bindings call the libraries directly; the installed app does not need GIR files.

An installed app keeps the Glitter it was built with. To ship a security release of Glitter, update GTKX or set
[`glitter.version`](/reference/@gtkx/config/index/type-aliases/GlitterOptions#version), then publish new packages.

### Debian and RPM dependencies

GTKX writes the dependencies of Debian and RPM packages, with the runtime requirements that it detects in the staged
binaries. With Glitter, they name the system libraries that Glitter needs, and glibc 2.28 or later. Without it, they
name the distribution's GTK and libadwaita.

RPM packages also require the shared library of every other library in `libraries`, such as
`libgtksourceview-5.so.0()(64bit)` for `GtkSource-5`, and those that the packaged binaries link, such as an
[additional native addon](/guide/advanced-packaging#additional-native-addons). RPM resolves them to the right package on
any distribution. That includes a library named by a path in a system library directory, which codegen records by its
soname, as [Configuration and codegen](/guide/configuration-and-codegen#the-config-file) describes. Debian has no such relation:
list the packages that ship those libraries in `deploy.depends.deb`, for example `["libgtksourceview-5-0"]`, or the
package installs on a system without them and the app fails to start. GTKX requires nothing for a library named by any
other path, such as one outside the system library directories or one missing on the build machine, so list its
package in `deploy.depends.rpm` as well. While `deploy.depends.deb` or `deploy.depends.rpm` is empty, a deployment of
that package warns and names the shared libraries it must cover, apart from those that the packages of GTK bring.
Declare other system packages through `deploy.depends` as well, such as one whose library an addon opens at run time.

### Libraries of your own

To ship a library that you build alongside the app, install it beside the bundled Node.js under the name that its GIR
file records, and let the dynamic linker search that directory:

```ts
extraFiles: { "lib/tasks/libtasks.so.0": "builddir/libtasks.so.0" },
launcherEnv: { LD_LIBRARY_PATH: "$ORIGIN" },
```

`tasks` is the app's `binaryName`, and the linker replaces `$ORIGIN` with the directory of the running program. No package
requires a library that it contains, but the libraries that yours links are dependencies like any other.

### Libraries a Flatpak needs

The GNOME runtime ships GTK, libadwaita, GtkSourceView and WebKitGTK, but not every library that an app can list in
`libraries`. Build each one that it lacks in [`deploy.flatpak.modules`](/reference/@gtkx/config/index/type-aliases/DeployFlatpakOptions#modules),
which takes the [modules of a Flatpak manifest](https://docs.flatpak.org/en/latest/manifests.html#modules):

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

A [source build](#publishing-on-flathub) generates the bindings from the GIR files that the modules install. The app does
not need those files, so `cleanup` removes them from the package.

Libraries that an [additional native addon](/guide/advanced-packaging#additional-native-addons) links need modules too
when the runtime lacks them. A deployment without modules warns about each missing library.

### Minimum library versions

Without Glitter, set the oldest GTK and libadwaita that your app supports in `deploy.minimumLibraryVersions`:

```ts
minimumLibraryVersions: { "Gtk-4.0": "4.20", "Adw-1": "1.8" },
```

GTKX writes both minimums into Debian and RPM package dependencies but does not infer them from your code, so raise
them when your app uses newer APIs. Publish the same requirements alongside an AppImage, and check prebuilt Flatpaks
against the selected GNOME runtime. With Glitter, these minimums change nothing, and a deployment warns about them.

GTKX knows the package names of GTK and libadwaita only. A minimum for any other library, such as
`{ "GtkSource-5": "5.14" }`, reaches no package: while `deploy.depends.deb` or `deploy.depends.rpm` is empty, a
deployment of that package warns and names the minimum. Add the distribution's package with that version yourself,
for example `"libgtksourceview-5-0 (>= 5.14)"` in `deploy.depends.deb` and `"gtksourceview5 >= 5.14"` in
`deploy.depends.rpm`.

### Libraries an AppImage needs

An AppImage cannot declare dependencies, so publish what it needs from the host alongside it: every library in
`libraries` beyond GTK and libadwaita, those that a native addon links and, without Glitter, GTK and libadwaita as well.
An AppImage with Glitter also needs the libraries below, which desktop installations have. A host without a desktop needs
their packages, named here as on Debian:

| Purpose          | Packages                                                                                                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js          | `libgcc-s1`, `libstdc++6`                                                                                                                                                   |
| Graphics         | `libepoxy0`, `libvulkan1`, `libegl1`, `libgles2`                                                                                                                            |
| X11 and input    | `libx11-6`, `libxi6`, `libxext6`, `libxcursor1`, `libxdamage1`, `libxfixes3`, `libxrandr2`, `libxinerama1`, `libxrender1`, `libxcb-render0`, `libxcb-shm0`, `libxkbcommon0` |
| Images and fonts | `libgdk-pixbuf-2.0-0`, `libpng16-16`, `libfontconfig1`, `fontconfig-config`, `shared-mime-info`                                                                             |
| Printing, system | `libcups2`, `libmount1`, `libselinux1`, `zlib1g`                                                                                                                            |
| Icons, settings  | `hicolor-icon-theme`, `adwaita-icon-theme`, `gsettings-desktop-schemas`                                                                                                     |

Playing video also needs GStreamer 1.24 or later on the host.

The AppImage carries libatomic, which Node.js needs and desktop installations can lack, beside the bundled Node.js, and
sets `LD_LIBRARY_PATH` to `$ORIGIN` so that Node.js finds it. If your `launcherEnv` sets that variable, keep `$ORIGIN` in
it.

### Proxies and certificate authorities

`fetch` and `node:http` ignore the proxy of the desktop's network settings and the certificate authorities added to the
system's store, both of which GIO follows. Where the proxy is required, every request fails, and a server whose
certificate comes from a company's own authority is refused with `unable to verify the first certificate`.

To trust the system's authorities, pass Node.js its `--use-system-ca` flag in `deploy`:

```ts
nodeFlags: ["--use-system-ca"],
```

`gtkx dev` and Vitest trust them when `NODE_USE_SYSTEM_CA=1` is set. In a Flatpak, the flag reads the store of the
runtime, which lacks the authorities added to the host.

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

Every later request of the app then goes through that proxy.

### Settings schemas

Debian, RPM, and Flatpak packages install the application's GSettings schemas into `share/glib-2.0/schemas`
under their prefix, where the system compiles them. Every schema shares that directory, so each schema file
name must start with the application ID.

## Third-party notices

Packages contain the application bundle, Node.js, GTKX's native addon and the imported resources, schemas,
fonts and translations, with license notices that cover bundled Node.js, GTKX and bundled JavaScript
dependencies and identify the platform libraries the application uses. With Glitter, the notices also name each
library it carries and link to its sources, and `lib/<binaryName>/glitter/licenses` holds the license texts.

Debian packages install the notices at `/usr/share/doc/<binaryName>/copyright`, and other targets at
`share/licenses/<binaryName>/THIRD-PARTY-NOTICES` under their installation prefix: `/app` for Flatpak, `/usr`
for RPM, and the AppImage's embedded `usr` directory.

## Customize a package

Keep packaging adjustments in `deploy`.

Flatpak defaults permit display access and hardware rendering. Add network or filesystem access only when
your application needs it; use the [Flatpak permission documentation](https://docs.flatpak.org/en/latest/sandbox-permissions.html)
to choose the arguments for `deploy.flatpak.finishArgs`.

To open files from the file manager, list their types in `deploy.fileAssociations` and set
`Gio.ApplicationFlags.HANDLES_OPEN` on the application element, which then receives the files in `onOpen`, as
[Opening links](/guide/navigation#opening-links) shows for URIs. Without the flag, the app exits with an error when
the file manager starts it with a file.

### Signing

Packages are unsigned until [`deploy.signing`](/reference/@gtkx/config/index/type-aliases/DeploySigningOptions) names a
key for their format: a private key file for Debian and RPM packages, and a key of your GPG keyring for Flatpaks and
AppImages.

```ts
signing: {
    deb: { keyFile: "signing/key.asc" },
    rpm: { keyFile: "signing/key.asc" },
},
```

When a passphrase protects the key file, set `NFPM_PASSPHRASE` for the deployment, from a secret in CI:

```bash
NFPM_PASSPHRASE="$SIGNING_PASSPHRASE" gtkx deploy --target deb,rpm
```

The [Flatpak](/reference/@gtkx/config/index/type-aliases/DeployFlatpakSigningOptions#gpgkeyid) and
[AppImage](/reference/@gtkx/config/index/type-aliases/DeployAppImageSigningOptions#gpgkeyid) options say where the
passphrase of a key in the keyring comes from.

### Screenshots

<span id="screenshots-and-releases"></span>Software centers download screenshots over the network, so GTKX turns the `file` of each `deploy.screenshots`
entry into a URL under `deploy.screenshotBaseUrl`. Push the screenshots before you publish a package.

<span id="run-with-bun-or-deno"></span><span id="standalone-executables-with-bun"></span><span id="additional-native-addons"></span><span id="desktop-actions"></span><span id="helper-commands"></span>[Advanced Packaging](/guide/advanced-packaging) covers running the bundle on Bun or Deno, additional native addons, desktop actions and helper commands.

## Source Flatpak builds {#publishing-on-flathub}

The default Flatpak mode packages the local build. Set `deploy.flatpak.mode` to `"source"` to generate a
manifest that checks out a pinned Git revision, installs dependencies offline, and runs `gtkx build` inside
the GNOME SDK:

```ts
flatpak: {
    mode: "source",
    source: { url: "https://github.com/you/tasks.git", tag: "v1.0.0" },
},
```

Put this inside `deploy` and use your application's public repository and release tag. Commit the sources,
lockfile, icons, license, translation catalogs, and [extra files](/reference/@gtkx/config/index/type-aliases/DeployOptions#extrafiles) that the manifest installs. Those files must
be available inside the project checkout.

Source mode needs a standalone project, with its lockfile and `packageManager` field in the application's
directory. An app in a [workspace](/guide/workspaces#monorepos) shares the lockfile and package
manager of the workspace root, so `gtkx deploy` stops with an error, including previews, when a workspace member
selects source mode. Package a workspace member as a prebuilt Flatpak, or move it into its own repository to
publish it from source.

Install [`flatpak-node-generator`](https://github.com/flatpak/flatpak-builder-tools/blob/master/node/README.md)
for dependency preparation, including previews. A pnpm
project needs a generator with `--pnpm-store-version`. Explicit pnpm pins support major versions 10, 11
(11.3.0 or later), and 12. The `packageManager` field must include an integrity digest.

A Yarn 2 or later project, recognized by its `yarn.lock` format, installs with the release its `packageManager`
field names instead of the SDK's Yarn 1, so that field is required.

With Glitter, the manifest lists its archives among the sources, with their digests, so the build finds them offline.

Keep the generated Flatpak manifest and `generated-sources.json` together, and regenerate them after dependency
changes, such as an update of GTKX, or after a change to `glitter.version`. When the pinned commit is in the
local checkout, `generated-sources.json` comes from the lockfile committed there, so commit dependency changes
before regenerating. Deployment stops with an error, including previews, when that commit has no lockfile.

Native npm dependencies and Glitter still use their packaged binaries, so review them against
[Flathub's source-build requirements](https://docs.flathub.org/docs/for-app-authors/requirements#building-from-source)
and test the final manifest before submission; a successful preview does not validate the source build. The
[Flatpak tutorial](/tutorial/flatpak) walks through the rest of the GTKX workflow.

<span id="flatpak-in-containers"></span>When Flatpak stops at `rofiles-fuse` in a container, see [Troubleshooting](/guide/troubleshooting#flatpak-stops-at-rofiles-fuse).
