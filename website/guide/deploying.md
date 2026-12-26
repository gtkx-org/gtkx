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

The [configuration API reference](/reference/@gtkx/config/) describes the packaging settings.

### Application icons

The example expects an icon such as `data/icons/hicolor/scalable/apps/com.example.Tasks.svg`. Keep
[other icons](/guide/assets#icons) elsewhere. Keep development icons in a separate directory too, and select it with a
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
npx gtkx deploy --target deb,rpm
```

<span id="architectures"></span>[`--arch`](/guide/cli#gtkx-deploy) builds Debian and RPM packages for the other
architecture.

### Build tools

Every deployment needs `desktop-file-validate`, `appstreamcli`, `tar` and `xz`. An application with
[translation catalogs](/guide/internationalization) also needs GNU gettext. Flatpak needs `flatpak` and either
`flatpak-builder` or the `org.flatpak.Builder` Flatpak. AppImage needs `file` and the libatomic library. The command
lists each tool that it misses. To build packages in CI, see
[Continuous integration](/guide/testing#continuous-integration).

Flatpak builds install the GNOME runtime and SDK from a remote named `flathub` in your user installation; a
system-wide `flathub` remote is not used. Add it once:

```bash
flatpak remote-add --user --if-not-exists flathub \
    https://dl.flathub.org/repo/flathub.flatpakrepo
```

## Preview and build

On Fedora, build an RPM of a scaffolded project:

```bash
npm run deploy -- --target rpm
```

Use `--target deb` on Debian or Ubuntu. With pnpm, run `pnpm run deploy --target rpm`, because `pnpm deploy` is a command of pnpm itself before 12.30.

The finished package is under `build/out`. Install it on a compatible system and open the application from the desktop launcher to check the packaged build.

To check the package's metadata first, add `--print-manifests`. It stops before packaging, with the desktop entry and AppStream metadata in `build/<arch>/metadata/` and the package manifests in `build/<arch>/targets/`.

### Production build output

`gtkx build` writes the production build to `dist/`. To package an existing build:

```bash
npx gtkx build
npx gtkx deploy --skip-build
```

<span id="child-processes"></span>Keep the files in `dist/` together.

## Runtime and library requirements

For prebuilt deployments, GTKX bundles Node.js with the application. See [DeployNodeOptions](/reference/@gtkx/config/index/type-aliases/DeployNodeOptions).

With [`future.v3UseGlitter`](/guide/configuration-and-codegen#gtk-from-glitter) on, every package also includes Glitter in
`lib/<binaryName>/glitter`, or in `lib` in a [source Flatpak](#publishing-on-flathub), and the app always runs on that
GTK and libadwaita. Glitter adds about 45 MB to the installed application and between 15 and 20 MB to a Debian package,
an RPM or an AppImage. Without the flag, GTK and libadwaita come from the host system or the Flatpak runtime.

An installed app keeps the Glitter it was built with. To ship a security release of Glitter, update GTKX or set
[`glitter.version`](/reference/@gtkx/config/index/type-aliases/GlitterOptions#version), then publish new packages.

Libraries that Glitter does not have, such as WebKitGTK, come from the host system or the Flatpak runtime either way. How
a package gets them depends on its format:

- <span id="debian-and-rpm-dependencies"></span>**RPM** packages require the shared libraries of the entries in
  `libraries` and of native addons, and RPM finds the packages that have them.
- **Debian** packages cannot do so. List the packages that ship those libraries in `deploy.depends.deb`, for example
  `["libwebkitgtk-6.0-4"]`, or the app fails to start on a system without them.
- <span id="libraries-a-flatpak-needs"></span>**Flatpak** packages use the GNOME runtime, which lacks some libraries. A
  deployment lists them, and [Libraries a Flatpak needs](/guide/advanced-packaging#libraries-a-flatpak-needs) shows how
  to build them into the package.
- <span id="libraries-an-appimage-needs"></span>An **AppImage** cannot declare dependencies, so publish what it needs
  from the host alongside it. [Libraries an AppImage needs](/guide/advanced-packaging#libraries-an-appimage-needs) lists
  the packages.

<span id="libraries-of-your-own"></span>A package can also contain [a library that you build
yourself](/guide/advanced-packaging#libraries-of-your-own).

<span id="minimum-library-versions"></span><span id="settings-schemas"></span><span id="proxies-and-certificate-authorities"></span>Without Glitter, set the oldest GTK and libadwaita that your app supports in
[`deploy.minimumLibraryVersions`](/reference/@gtkx/config/index/type-aliases/DeployOptions#minimumlibraryversions), since
GTKX does not infer them from your code.

## Third-party notices

Packages include license notices for Node.js, GTKX, Glitter and the bundled JavaScript dependencies.

## Customize a package

Flatpak defaults permit display access and hardware rendering. Add network or filesystem access only when
your application needs it; use the [Flatpak permission documentation](https://docs.flatpak.org/en/latest/sandbox-permissions.html)
to choose the arguments for `deploy.flatpak.finishArgs`.

To open files from the file manager, list their types in `deploy.fileAssociations`, as
[Application Lifecycle](/guide/application-lifecycle#opening-files-from-the-file-manager) shows.

### Signing

Packages are unsigned until [`deploy.signing`](/reference/@gtkx/config/index/type-aliases/DeploySigningOptions) sets a
key for their format: a private key file for Debian and RPM packages, and a key of your GPG keyring for Flatpaks and
AppImages.

```ts
signing: {
    deb: { keyFile: "signing/key.asc" },
    rpm: { keyFile: "signing/key.asc" },
},
```

If a passphrase protects the key file, set the environment variable that the reference of `keyFile` gives for
[Debian packages](/reference/@gtkx/config/index/type-aliases/DeployDebSigningOptions#keyfile) or [RPM packages](/reference/@gtkx/config/index/type-aliases/DeployRpmSigningOptions#keyfile).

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

After you commit the lockfile, generate the Flatpak manifest and `generated-sources.json`:

```bash
npx gtkx deploy --target flatpak --print-manifests
```

Both files are in `build/<arch>/targets/flatpak/`. With Glitter, the manifest builds its libraries from source, with the
patches in the `glitter` folder beside it. Keep all of them together, and regenerate them after dependency changes, such
as an update of GTKX, or after a change to `glitter.version`.

Native npm dependencies still use their packaged binaries, so review them against
[Flathub's source-build requirements](https://docs.flathub.org/docs/for-app-authors/requirements#building-from-source)
and test the final manifest before submission; a successful preview does not validate the source build.
<span id="flatpak-in-containers"></span>The [Flatpak tutorial](/tutorial/flatpak) covers Flathub's linter and the
submission.

## Publish a new version

Raise the `version` in `package.json` and add the release to
[`deploy.releases`](/reference/@gtkx/config/index/type-aliases/DeployOptions#releases), whose notes software centers show:

```ts
releases: [
    {
        version: "1.1.0",
        date: "2026-03-02",
        notes: ["Tasks can have a due date."],
    },
    { version: "1.0.0", date: "2026-01-15" },
],
```

Run `npm run deploy` again and publish what it builds. An installed app does not update itself. How users get the new
version depends on the package:

| Package                 | What you publish                                                                                                                                                                                                                                                                 | How users get it                                                                                                                |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Flatpak on Flathub      | A [pull request](https://docs.flathub.org/docs/for-app-authors/maintenance#creating-updates) to the app's Flathub repository, with the [manifest](#publishing-on-flathub) generated for the new `tag`                                                                            | With their other Flatpak updates                                                                                                |
| `.flatpak` bundle       | The new bundle, as a download                                                                                                                                                                                                                                                    | They install it over the old one; `flatpak update` does not find it                                                             |
| Debian and RPM packages | The new package, in an APT or DNF repository of your own or as a download                                                                                                                                                                                                        | With their system updates if they added the repository; otherwise they install the download over the old one                    |
| AppImage                | The new file, with the `.zsync` file that `gtkx deploy` writes beside it when [`updateInformation`](/reference/@gtkx/config/index/type-aliases/DeployAppImageOptions#updateinformation) says [where it will be](https://docs.appimage.org/packaging-guide/optional/updates.html) | With a tool such as [AppImageUpdate](https://github.com/AppImageCommunity/AppImageUpdate); otherwise they download the new file |
