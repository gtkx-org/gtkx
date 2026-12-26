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

### Application icons

The example expects an icon such as `data/icons/hicolor/scalable/apps/com.example.Tasks.svg`. A theme
directory must contain an application icon named after `applicationId` under `hicolor/<size>/apps`.

Theme directories are copied in full, so keep [other icons](/guide/assets#icons) elsewhere. Keep development icons in
a separate directory too, and select it with a
[`$development` override](/guide/configuration-and-codegen#modes-and-shared-configuration).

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

Every deployment needs `desktop-file-validate`, `appstreamcli`, `tar` and `xz`. An application with
[translation catalogs](/guide/internationalization) also needs GNU gettext. Flatpak needs `flatpak` and either
`flatpak-builder` or the `org.flatpak.Builder` Flatpak. AppImage needs `file` and the libatomic library. The command
names each tool that it misses. To build packages in CI, see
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

Use `--target deb` on Debian or Ubuntu. The preview builds and stages the application with its Node.js runtime,
validates the desktop entry and AppStream metadata, writes them to `build/<arch>/metadata/` and the package manifests to
`build/<arch>/targets/`, and stops before creating packages.

Remove [`--print-manifests`](/guide/cli#gtkx-deploy) to build the package:

```bash
npm run deploy -- --target rpm
```

The finished package is under `build/out`. Install it on a compatible system and open the application from
the desktop launcher to check the packaged build.

### Production build output

`gtkx build` writes the production build to `dist/`. To package an existing build:

```bash
gtkx build
gtkx deploy --skip-build
```

Keep the files in `dist/` together. Changes to the `deploy` block alone do not need a rebuild.

The build warns about a file or [native addon](/guide/advanced-packaging#additional-native-addons) of a dependency
that it leaves out. The app starts without them if the code has a fallback, so run `node dist/bundle.mjs` and use the
features that a warning names before you publish the package.

<span id="child-processes"></span>The build also contains the [child processes](/guide/workers#child-processes) that the
app starts with `fork`.

### Architectures

Deployment uses the host architecture unless `deploy.architectures` or [`--arch`](/guide/cli#gtkx-deploy) selects `x64`, `arm64`, or both:

```bash
gtkx deploy --target deb,rpm --arch x64,arm64
```

Only Debian and RPM packages support cross-building.

## Runtime and library requirements

For prebuilt deployments, GTKX bundles Node.js with the application. See [DeployNodeOptions](/reference/@gtkx/config/index/type-aliases/DeployNodeOptions).

With [`future.v3UseGlitter`](/guide/configuration-and-codegen#gtk-from-glitter) on, every package also carries Glitter in
`lib/<binaryName>/glitter`, and the app always runs on that GTK and libadwaita. Glitter adds about 45 MB to the
installed application and between 15 and 20 MB to a Debian package, an RPM or an AppImage. Without the flag, GTK and
libadwaita come from the host system or the Flatpak runtime.

An installed app keeps the Glitter it was built with. To ship a security release of Glitter, update GTKX or set
[`glitter.version`](/reference/@gtkx/config/index/type-aliases/GlitterOptions#version), then publish new packages.

Other native libraries, such as GtkSourceView, come from the host system or the Flatpak runtime either way. Generated
GTKX bindings call the libraries directly; the installed app does not need GIR files.

How a package gets those libraries depends on its format:

- <span id="debian-and-rpm-dependencies"></span>**RPM** packages require the shared libraries of the entries in
  `libraries` and of native addons, and RPM finds the packages that have them.
- **Debian** packages cannot do so. List the packages that ship those libraries in `deploy.depends.deb`, for example
  `["libgtksourceview-5-0"]`, or the app fails to start on a system without them.
- <span id="libraries-a-flatpak-needs"></span>**Flatpak** packages use the GNOME runtime, which lacks some libraries. A
  deployment names them, and [Libraries a Flatpak needs](/guide/advanced-packaging#libraries-a-flatpak-needs) shows how
  to build them into the package.
- <span id="libraries-an-appimage-needs"></span>An **AppImage** cannot declare dependencies, so publish what it needs
  from the host alongside it. [Libraries an AppImage needs](/guide/advanced-packaging#libraries-an-appimage-needs) lists
  the packages.

<span id="libraries-of-your-own"></span>A package can also contain [a library that you build
yourself](/guide/advanced-packaging#libraries-of-your-own).

<span id="minimum-library-versions"></span>Without Glitter, set the oldest GTK and libadwaita that your app supports in
[`deploy.minimumLibraryVersions`](/reference/@gtkx/config/index/type-aliases/DeployOptions#minimumlibraryversions), since
GTKX does not infer them from your code.

<span id="proxies-and-certificate-authorities"></span>If the requests of an installed app fail behind a proxy or with a
company's certificate, see
[Troubleshooting](/guide/troubleshooting#requests-fail-behind-a-proxy-or-with-a-company-certificate).

### Settings schemas

Debian, RPM, and Flatpak packages install the application's GSettings schemas into `share/glib-2.0/schemas`
under their prefix, where the system compiles them. Every schema shares that directory, so each schema file
name must start with the application ID.

## Third-party notices

Packages carry license notices for Node.js, GTKX, Glitter and the bundled JavaScript dependencies. Debian packages
install them at `/usr/share/doc/<binaryName>/copyright`, and the others at
`share/licenses/<binaryName>/THIRD-PARTY-NOTICES` below their prefix.

## Customize a package

Flatpak defaults permit display access and hardware rendering. Add network or filesystem access only when
your application needs it; use the [Flatpak permission documentation](https://docs.flatpak.org/en/latest/sandbox-permissions.html)
to choose the arguments for `deploy.flatpak.finishArgs`.

To open files from the file manager, list their types in `deploy.fileAssociations` and set
`Gio.ApplicationFlags.HANDLES_OPEN` on the application element, which then receives the files in `onOpen`, as
[Opening links](/guide/navigation-state#opening-links) shows for URIs.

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

### Screenshots

<span id="screenshots-and-releases"></span>Software centers download screenshots over the network, so GTKX turns the `file` of each `deploy.screenshots`
entry into a URL under `deploy.screenshotBaseUrl`. Push the screenshots before you publish a package.

<span id="run-with-bun-or-deno"></span><span id="standalone-executables-with-bun"></span><span id="additional-native-addons"></span><span id="desktop-actions"></span><span id="helper-commands"></span>[Advanced Packaging](/guide/advanced-packaging) covers running the bundle on Bun or Deno, native libraries and addons, desktop actions and helper commands.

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

Source mode needs a standalone project, not a member of a [workspace](/guide/workspaces#monorepos).

Install [`flatpak-node-generator`](https://github.com/flatpak/flatpak-builder-tools/blob/master/node/README.md)
for dependency preparation, including previews.

After you commit the lockfile, generate the Flatpak manifest and `generated-sources.json`, and keep both files together.
Regenerate them after dependency changes, such as an update of GTKX, or after a change to `glitter.version`.

Native npm dependencies and Glitter still use their packaged binaries, so review them against
[Flathub's source-build requirements](https://docs.flathub.org/docs/for-app-authors/requirements#building-from-source)
and test the final manifest before submission; a successful preview does not validate the source build. The
[Flatpak tutorial](/tutorial/flatpak) walks through the rest of the GTKX workflow.

<span id="flatpak-in-containers"></span>When Flatpak stops at `rofiles-fuse` in a container, see [Troubleshooting](/guide/troubleshooting#flatpak-stops-at-rofiles-fuse).
