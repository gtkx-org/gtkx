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
        minimumLibraryVersions: { "Gtk-4.0": "4.20", "Adw-1": "1.8" },
    },
});
```

Without a `deploy` block, the command stops and suggests a starter configuration. `defineConfig` provides
completion for packaging settings; the [configuration API reference](/reference/@gtkx/config/) describes
its exported types.

GTKX sets the program name to the last segment of the production application ID before the entry module runs,
as GJS does before an app's code. `--help` prints it as the usage line, and GTK's X11 backend uses it as the
window class, even when a library such as GStreamer initializes while the app's modules load. To choose
another name, call `GLib.setPrgname()` before the application starts.

### Application icons

The example expects an icon such as `data/icons/hicolor/scalable/apps/com.example.Tasks.svg`. A theme
directory must contain an application icon named after `applicationId` under `hicolor/<size>/apps`.

You can also point `applicationIcon` at a single SVG, PNG, or XPM file. When the option is omitted, GTKX looks
for exactly one `<applicationId>.svg`, `.png`, or `.xpm` in the project root. Deployment requires an icon.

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

Flatpak is the default. Set `deploy.targets` for the project's usual formats, or override them for one run with [`--target`](/guide/cli#gtkx-deploy):

```bash
gtkx deploy --target deb,rpm
```

### Build tools

Every deployment needs `desktop-file-validate` and `appstreamcli`. Downloaded archives need `tar`;
applications with translation catalogs also need GNU gettext. See [Internationalization](/guide/internationalization)
for the catalog workflow.

Flatpak needs `flatpak` and either `flatpak-builder` or the `org.flatpak.Builder` Flatpak. AppImage needs
`file`. GTKX downloads and verifies `nfpm` for Debian/RPM packaging and `appimagetool` for AppImage packaging.

Flatpak builds install the GNOME runtime and SDK from a remote named `flathub` in your user installation; a
system-wide `flathub` remote is not used. Add it once:

```bash
flatpak remote-add --user --if-not-exists flathub \
    https://dl.flathub.org/repo/flathub.flatpakrepo
```

To use a local nFPM installation, set `deploy.tools.nfpm` to an executable name such as `"nfpm"` or a path such as `"./tools/nfpm"`. Relative paths start at the project root.

## Preview and build

From a scaffolded project on Fedora, preview an RPM:

```bash
npm run deploy -- --target rpm --print-manifests
```

With pnpm, run `pnpm run deploy --target rpm --print-manifests`; `pnpm deploy` is pnpm's built-in command and does not run the script.

Use `--target deb` on Debian or Ubuntu. The preview builds and stages the application, writes the generated
metadata to `build/<arch>/metadata/` and the package manifests to `build/<arch>/targets/`, and stops before
creating packages.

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

[`--skip-build`](/guide/cli#gtkx-deploy) always reads `dist/`; the deployment's `--out` option selects the package
directory, not the build directory. Keep `dist/gtkx-schemas.json` beside the bundle: it records the build's entry,
configuration, imported schemas, and dependency notices. Deployment rejects a build of another entry, such as a
helper built without `--out`, a different production configuration, or an older metadata format; rebuild to update
it. Changes to the `deploy` block alone do not need a rebuild. Generated bundles contain their JavaScript dependencies; unresolved package imports fail the build.

### Architectures

Deployment uses the host architecture unless `deploy.architectures` or [`--arch`](/guide/cli#gtkx-deploy) selects `x64`, `arm64`, or both:

```bash
gtkx deploy --target deb,rpm --arch x64,arm64
```

Only Debian and RPM packages support cross-building. Flatpak and AppImage must be built on their target
architecture. Cross-building also requires the default `deploy.node.source: "download"`; GTKX obtains the
matching Node.js runtime and native addon.

## Runtime and library requirements

For prebuilt deployments, GTKX bundles Node.js with the application. The default download is pinned to
26.13.1, verified, and cached. Use `deploy.node.version` to choose another supported version. The `host` and `path` sources use an existing
runtime; GTKX checks its version and portability. See [DeployNodeOptions](/reference/@gtkx/config/index/type-aliases/DeployNodeOptions).

GTK, libadwaita, and other native libraries come from the host system or the Flatpak runtime. Generated GTKX
bindings call those libraries directly; the installed app does not need GIR files. An AppImage still needs
compatible native libraries on the host.

Debian and RPM dependencies include GTK, libadwaita, and runtime requirements detected from staged binaries.
RPM packages also require the shared library of every other library in `libraries`, such as
`libgtksourceview-5.so.0()(64bit)` for `GtkSource-5`, which RPM resolves to the right package on any distribution.
Debian has no such relation: list the packages that ship those libraries in `deploy.depends.deb`, for example
`["libgtksourceview-5-0"]`, or the package installs on a system without them and the app fails to start. While
`deploy.depends.deb` is empty, a deb deployment warns and names the shared libraries it must cover. Declare other
system packages through `deploy.depends` as well.

The opening example sets the GTKX baseline in `deploy.minimumLibraryVersions`. GTKX writes these minimums into
Debian and RPM package dependencies but does not infer them from your code, so raise them when your app uses newer
APIs, for example `{ "Gtk-4.0": "4.22", "Adw-1": "1.8" }`. Publish the same requirements alongside an AppImage, and
check prebuilt Flatpaks against the selected GNOME runtime.

### Settings schemas

Debian, RPM, and Flatpak packages install the application's GSettings schemas into `share/glib-2.0/schemas`
under their prefix, where the system compiles them. Every schema shares that directory, so each schema file
name must start with the application ID.

## Third-party notices

Packages contain the application bundle, Node.js, GTKX's native addon and the imported resources, schemas,
fonts and translations, with license notices that cover bundled Node.js, GTKX and bundled JavaScript
dependencies and identify the platform libraries the application uses. Debian packages install the notices at
`/usr/share/doc/<binaryName>/copyright`, and other targets at
`share/licenses/<binaryName>/THIRD-PARTY-NOTICES` under their installation prefix: `/app` for Flatpak, `/usr`
for RPM, and the AppImage's embedded `usr` directory.

## Customize a package

Keep packaging adjustments in `deploy`. For example, `flatpak.finishArgs` configures sandbox permissions,
`extraFiles` includes additional files, and `metainfoExtra` adds uncommon AppStream metadata before validation.

Flatpak defaults permit display access and hardware rendering. Add network or filesystem access only when
your application needs it; use the [Flatpak permission documentation](https://docs.flatpak.org/en/latest/sandbox-permissions.html)
to choose the arguments for `deploy.flatpak.finishArgs`.

Extra files must exist before deployment starts. Their destinations are relative to the installation prefix;
see [DeployExtraFileOptions](/reference/@gtkx/config/index/type-aliases/DeployExtraFileOptions) for explicit
file modes. A directory source installs every file below it, so a directory of man pages or a whole build output
takes one entry.

### Screenshots and releases

Each `deploy.screenshots` entry takes an absolute `url` or a `file` relative to the project root. Software centers
download screenshots over the network, so GTKX turns each `file` into a URL under `deploy.screenshotBaseUrl`.
Without that option, GTKX uses the raw file URL of the project's GitHub or GitLab `origin` remote on its default
branch, and deployment stops when there is no such remote. Push the screenshots before you publish a package.

`deploy.releases` lists the release history. It defaults to one release for the `package.json` version, dated
on the day of the build or by `SOURCE_DATE_EPOCH`.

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
lockfile, icons, license, translation catalogs, and extra files that the manifest installs. Those files must
be available inside the project checkout.

Source mode needs a standalone project, with its lockfile and `packageManager` field in the application's
directory. An app in a [workspace](/guide/workspaces#monorepos) shares the lockfile and package
manager of the workspace root, so `gtkx deploy` stops with an error, including previews, when a workspace member
selects source mode. Package a workspace member as a prebuilt Flatpak, or move it into its own repository to
publish it from source.

Install [`flatpak-node-generator`](https://github.com/flatpak/flatpak-builder-tools/blob/master/node/README.md)
for dependency preparation, including previews. GTKX detects npm, pnpm, or yarn from the lockfile. A pnpm
project needs a generator with `--pnpm-store-version`. Explicit pnpm pins support major versions 10, 11
(11.3.0 or later), and 12. The `packageManager` field must include an integrity digest.

A Yarn 2 or later project, recognized by its `yarn.lock` format, installs with the release its `packageManager`
field names instead of the SDK's Yarn 1, so that field is required.

Keep the generated Flatpak manifest and `generated-sources.json` together, and regenerate them after dependency
changes. When the pinned commit is in the local checkout, `generated-sources.json` comes from the lockfile
committed there, so commit dependency changes before regenerating. Deployment stops with an error, including
previews, when that commit has no lockfile.

Native npm dependencies still use their packaged binaries, so review them against
[Flathub's source-build requirements](https://docs.flathub.org/docs/for-app-authors/requirements#building-from-source)
and test the final manifest before submission; a successful preview does not validate the source build. The
[Flatpak tutorial](/tutorial/flatpak) walks through the rest of the GTKX workflow.

<span id="flatpak-in-containers"></span>When Flatpak stops at `rofiles-fuse` in a container, see [Troubleshooting](/guide/troubleshooting#flatpak-stops-at-rofiles-fuse).
