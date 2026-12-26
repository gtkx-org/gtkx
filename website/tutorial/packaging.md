---
description: "Describe Notes for launchers and software centers, give it an icon, and build deb, rpm and AppImage packages."
---

# Package the App

Describe Notes for launchers and software centers, give it an icon, and build packages that install it like any other desktop app.

A Linux desktop learns about an installed app from two files: a [desktop entry](https://specifications.freedesktop.org/desktop-entry-spec/latest/), which launchers read for the app's name, icon and command, and [AppStream metadata](https://www.freedesktop.org/software/appstream/docs/chap-Metadata.html), which software centers read for its description, screenshots and releases. `gtkx deploy` generates both from `gtkx.config.ts` and `package.json`, validates them, and packages them with the build. [Deploying](/guide/deploying) covers every target and option.

## Application metadata

The scaffold's `deploy` block holds placeholders. Replace it with Notes' own metadata:

<<< @/figures/tutorial/packaging/gtkx.config.ts{9-10,12-14,16-44} [gtkx.config.ts]

Add each new version to `releases`. [`DeployOptions`](/reference/@gtkx/config/index/type-aliases/DeployOptions) describes every field.

Rename the package to `gtkx-notes`, set these fields, and check `author`, which becomes the developer:

```json [package.json]
{
    "name": "gtkx-notes",
    "version": "1.0.0",
    "license": "MPL-2.0",
    "homepage": "https://gtkx.dev"
}
```

Opening Notes from the launcher while it runs activates the running app. Present its window there, as [The application element](/guide/application-lifecycle#the-application-element) explains:

<<< @/figures/tutorial/packaging/src/app.tsx{17-19} [src/app.tsx]

Notes is translated, so its metadata needs French text too. The next `npm run deploy` adds it to `po/fr.po`. Translate it as in [Translate the App](/tutorial/internationalization#add-a-translation). Gettext guesses some of these texts from earlier ones and marks them `#, fuzzy`: correct the guess and delete that mark, or the text stays untranslated.

## Icons and screenshots

Replace the scaffold's placeholder icon with the Notes icon and add its symbolic variant, both from the finished app's [`data/icons`](https://github.com/gtkx-org/gtkx/tree/v2.11.0/tutorial/data/icons); the GNOME HIG describes both kinds of [app icon](https://developer.gnome.org/hig/guidelines/app-icons.html):

```text
data/icons/hicolor/scalable/apps/dev.gtkx.Notes.svg
data/icons/hicolor/symbolic/apps/dev.gtkx.Notes-symbolic.svg
```

The About dialog shows the icon, named by the `applicationId` of [`virtual:gtkx-config`](/guide/configuration-and-codegen#modes-and-shared-configuration), and the version from `package.json`:

<<< @/figures/tutorial/packaging/src/dialogs/about.tsx{4-5,14-15} [src/dialogs/about.tsx]

`screenshots` lists the PNGs in [`assets/`](https://github.com/gtkx-org/gtkx/tree/v2.11.0/tutorial/assets). `screenshotBaseUrl` is the URL of the finished app's repository; for an app of your own, see [Screenshots](/guide/deploying#screenshots).

## Build the packages

Preview the metadata first. This validates it and writes it to `build/<arch>/metadata/` without creating packages:

```bash
npm run deploy -- --print-manifests
```

An excerpt of the generated desktop entry shows where the values went. The command, `gtkx-notes`, is the `name` in `package.json`:

```ini [build/x64/metadata/dev.gtkx.Notes.desktop]
[Desktop Entry]
Type=Application
Name=Notes
GenericName=Markdown Notes
Comment=Write Markdown notes kept as plain files
Exec=gtkx-notes
Icon=dev.gtkx.Notes
Categories=Utility;TextEditor;
Keywords=Notes;Markdown;Notebook;Writing;
DBusActivatable=true
```

`npm run deploy` builds each target in `targets` into `build/out`. The Flatpak can't reach the notes folder until [Prepare for Flathub](/tutorial/flatpak) grants it, so build the other formats now:

```bash
npm run deploy -- --target deb,rpm,appimage
```

The command lists any system tool it misses; see [Build tools](/guide/deploying#build-tools).

## Run it

Close the window that `npm run dev` opened, because starting the package would only activate it. Install the package for your distribution, on Fedora with `sudo dnf install ./build/out/*.rpm` and on Debian or Ubuntu with `sudo apt install ./build/out/*.deb`. Notes appears in the launcher with its icon. The package is named `gtkx-notes`, which is also what you remove later. The AppImage runs without installing:

```bash
./build/out/Notes-*.AppImage
```

Open the main menu and choose **About Notes**.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-packaging-light.png" width="720" height="480" loading="lazy" alt="The Notes window with the About dialog open: the yellow Notes icon with a Markdown heading mark, the name Notes, the developer GTKX, the version 1.0.0, and Details and Report an Issue rows." />
    <img class="result-dark" src="/figures/tutorial-packaging-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with the About dialog open in the dark style: the yellow Notes icon with a Markdown heading mark, the name Notes, the developer GTKX, the version 1.0.0, and Details and Report an Issue rows." />
    <figcaption>Captured from <a href="#icons-and-screenshots"><code>src/dialogs/about.tsx</code></a> above, after choosing About Notes.</figcaption>
</figure>
