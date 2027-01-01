import { z } from "zod";
import {
    absolutePathRecord,
    fileExtension,
    flag,
    girLibrary,
    relativePathRecord,
    text,
    textList,
    textRecord,
    url,
} from "./schema-text.ts";

/** Package relations of one kind, such as dependencies, in Debian and RPM dependency syntax. */
type DeployPackageRelationOptions = {
    /**
     * Package relations expressed in Debian dependency syntax.
     *
     * @defaultValue `[]`
     */
    deb?: string[] | undefined;
    /**
     * Package relations expressed in RPM dependency syntax.
     *
     * @defaultValue `[]`
     */
    rpm?: string[] | undefined;
};

/** Package relations of a kind only Debian packages have, in Debian dependency syntax. */
type DeployDebPackageRelationOptions = {
    /**
     * Package relations expressed in Debian dependency syntax. RPM has no equivalent relation.
     *
     * @defaultValue `[]`
     */
    deb?: string[] | undefined;
};

/** The `deploy.developer` options: who develops and maintains the application. */
type DeployDeveloperOptions = {
    /**
     * Reverse-DNS developer identifier.
     *
     * @defaultValue The application ID without its last segment, such as `com.example` for `com.example.Tasks`;
     * none when the application ID has only two segments
     */
    id?: string | undefined;
    /**
     * Developer or organization name. Deployment fails when neither this nor the `package.json` author is set.
     *
     * @defaultValue The `author` name in `package.json`
     */
    name?: string | undefined;
    /**
     * Maintainer email address.
     *
     * @defaultValue The `author` email in `package.json`, if it has one
     */
    email?: string | undefined;
};

/** One software-center screenshot in `deploy.screenshots`. Either `url` or `file` must be set. */
type DeployScreenshotOptions = {
    /**
     * Absolute URL of a PNG or JPEG screenshot. Takes precedence over `file`.
     *
     * @defaultValue None; each entry sets `url` or `file`
     */
    url?: string | undefined;
    /**
     * Screenshot path relative to the project root, resolved against `screenshotBaseUrl`. Write the name as it is on
     * disk: `gtkx deploy` encodes it for the URL.
     *
     * @defaultValue None; each entry sets `url` or `file`
     */
    file?: string | undefined;
    /**
     * Caption displayed with the screenshot in software centers.
     *
     * @defaultValue None: the screenshot has no `caption`
     */
    caption?: string | undefined;
    /**
     * Marks the primary screenshot. Only the first entry set to `true` is used.
     *
     * @defaultValue `false`; when no entry sets it, no screenshot is marked primary
     */
    isDefault?: boolean | undefined;
};

/** One AppStream release-history entry in `deploy.releases`. */
type DeployReleaseOptions = {
    /** Application version described by this release. */
    version: string;
    /** Release date in `YYYY-MM-DD` format. */
    date: string;
    /**
     * AppStream release classification.
     *
     * @defaultValue None: the release has no `type` attribute, which AppStream reads as `stable`
     */
    type?: "development" | "snapshot" | "stable" | undefined;
    /**
     * AppStream update urgency.
     *
     * @defaultValue None: the release has no `urgency` attribute
     */
    urgency?: "critical" | "high" | "low" | "medium" | undefined;
    /**
     * Release notes, with each entry rendered as a paragraph.
     *
     * @defaultValue `[]`
     */
    notes?: string[] | undefined;
    /**
     * Absolute URL containing further details about the release.
     *
     * @defaultValue None: the release has no `url` element
     */
    url?: string | undefined;
};

/** One file extension and MIME type registered through `deploy.fileAssociations`. */
type DeployFileAssociationOptions = {
    /** File extension to associate with the application, without a leading dot. */
    extension: string;
    /** MIME type registered for the file extension. */
    mimeType: string;
    /**
     * Human-readable description of the file type.
     *
     * @defaultValue None: the MIME type has no `comment`
     */
    description?: string | undefined;
    /**
     * Icon theme name that file managers use for files of the type. Install the icon with the `applicationIcon` theme
     * or `extraFiles`. Start its name with the application ID, such as `com.example.Tasks-document`: Flatpak exports no
     * other icon.
     *
     * @defaultValue None: the MIME type has no `icon`
     */
    icon?: string | undefined;
};

/** One desktop launcher action in `deploy.desktopActions`, keyed by its action ID. */
type DeployDesktopActionOptions = {
    /** Action label shown in the desktop launcher menu. */
    name: string;
    /**
     * Arguments appended to the launch command when the action is chosen. Launchers activate the `app.<id>`
     * application action of a D-Bus-activatable application instead of running this command. An AppImage has no D-Bus
     * activation and always runs the command, so an application packaged as one needs arguments here and a
     * `command-line` handler that does the same as the action.
     *
     * @defaultValue `[]`
     */
    args?: string[] | undefined;
    /**
     * Icon theme name used for the action.
     *
     * @defaultValue None: the action has no `Icon` key
     */
    icon?: string | undefined;
};

/** The `deploy.branding` colors software centers use around the application's listing. */
type DeployBrandingOptions = {
    /** Primary AppStream branding color for light mode, in `#rrggbb` format. */
    light: string;
    /** Primary AppStream branding color for dark mode, in `#rrggbb` format. */
    dark: string;
};

/**
 * An `extraFiles` entry of `deploy`, `deploy.deb` or `deploy.rpm` in object form: the source file or directory,
 * resolved against the project root, that is installed at the entry's destination, and the octal mode it is
 * installed with.
 */
type DeployExtraFileOptions = {
    /** Source file or directory path, resolved relative to the project root. */
    source: string;
    /**
     * Octal file mode, applied to every file of a directory source. Setuid and setgid bits are rejected.
     *
     * @defaultValue `"0755"` for a file whose source is executable, `"0644"` otherwise
     */
    mode?: string | undefined;
};

/**
 * The `deploy.node` options: where the Node.js runtime bundled with the application comes from, the version it
 * is expected to be, whether its binary is stripped, and whether the installed app keeps a compile cache.
 */
type DeployNodeOptions = {
    /**
     * Runtime source: an official download, the running Node.js executable, or `path`. A download is verified
     * against the published checksums and cached. The `host` and `path` sources use an existing runtime, whose
     * version `gtkx deploy` checks against the minimum it supports and against `version` when set. Every runtime is
     * checked for portability.
     *
     * @defaultValue `"download"`
     */
    source?: "download" | "host" | "path" | undefined;
    /**
     * Expected Node.js version: the version a download fetches, and the version a `host` or `path` runtime must
     * have when set.
     *
     * @defaultValue `"26.15.1"` for a downloaded runtime
     */
    version?: string | undefined;
    /**
     * Node.js executable path relative to the project root, required when `source` is `path`.
     *
     * @defaultValue None; required when `source` is `"path"`
     */
    path?: string | undefined;
    /**
     * Strip the runtime when its architecture matches the host and `strip` is available.
     *
     * @defaultValue `true`
     */
    shouldStrip?: boolean | undefined;
    /**
     * Whether the installed app keeps Node.js's compile cache in `$XDG_CACHE_HOME/<binaryName>/node`. The first start
     * after an update replaces the earlier version's cache. `false` turns the cache off. An AppImage never keeps one,
     * because its files have a new path on every start.
     *
     * @defaultValue `true`
     */
    shouldUseCompileCache?: boolean | undefined;
};

/**
 * The `deploy.scripts` options: maintainer scripts for Debian and RPM packages. Each value is a path to a
 * shell script file, not inline shell; the package includes the file's content.
 */
type DeployScriptsOptions = {
    /**
     * Path to a shell script, relative to the project root, run before installing a Debian or RPM package.
     *
     * @defaultValue None: `gtkx deploy` adds no script for this step
     */
    preInstall?: string | undefined;
    /**
     * Path to a shell script, relative to the project root, run after installing a Debian or RPM package.
     *
     * @defaultValue None: `gtkx deploy` adds no script for this step
     */
    postInstall?: string | undefined;
    /**
     * Path to a shell script, relative to the project root, run before removing a Debian or RPM package.
     *
     * @defaultValue None: `gtkx deploy` adds no script for this step
     */
    preRemove?: string | undefined;
    /**
     * Path to a shell script, relative to the project root, run after removing a Debian or RPM package.
     *
     * @defaultValue None: `gtkx deploy` adds no script for this step
     */
    postRemove?: string | undefined;
};

/** The `deploy.tools` options: executables `gtkx deploy` runs instead of the ones it downloads. */
type DeployToolsOptions = {
    /**
     * nFPM executable name or path relative to the project root.
     *
     * @defaultValue A pinned nFPM release that `gtkx deploy` downloads and verifies against its `sha256`
     */
    nfpm?: string | undefined;
};

/** The `deploy.deb` options: Debian package metadata and compression. */
type DeployDebOptions = {
    /**
     * Debian package name. The package installs its license and the notices of its third-party software as
     * `/usr/share/doc/<packageName>/copyright`. A file that `extraFiles` installs there replaces the generated one.
     *
     * @defaultValue `deploy.binaryName`
     */
    packageName?: string | undefined;
    /**
     * Debian archive section.
     *
     * @defaultValue Derived from `deploy.categories`, such as `devel` for `Development`, or `misc` when no
     * category matches
     */
    section?: string | undefined;
    /**
     * Debian package priority.
     *
     * @defaultValue `"optional"`
     */
    priority?: string | undefined;
    /**
     * Compression used for the Debian package payload.
     *
     * @defaultValue nFPM's default, `gzip`
     */
    compression?: "gzip" | "none" | "xz" | "zstd" | undefined;
    /**
     * Additional Debian control fields, keyed by field name.
     *
     * @defaultValue `{}`
     */
    fields?: Record<string, string> | undefined;
    /**
     * Extra files that only the Debian package installs, keyed by absolute destination, without a `..` segment. Use it
     * for a destination outside `/usr`, which {@link DeployOptions.extraFiles} cannot reach. Each value takes the form
     * it has there. The package installs a file below `/etc` as a configuration file: an upgrade keeps the changes made
     * to it, and only a purge removes it.
     *
     * @defaultValue `{}`
     * @example
     * ```ts
     * extraFiles: { "/etc/chromium/native-messaging-hosts/com.example.tasks.json": "data/com.example.tasks.json" },
     * ```
     */
    extraFiles?: Record<`/${string}`, string | DeployExtraFileOptions> | undefined;
};

/** The `deploy.rpm` options: RPM package metadata and compression. */
type DeployRpmOptions = {
    /**
     * RPM package name. The package installs its license and the notices of its third-party software in
     * `/usr/share/licenses/<packageName>`. A file that `extraFiles` installs there replaces the generated one of the
     * same name.
     *
     * @defaultValue `deploy.binaryName`
     */
    packageName?: string | undefined;
    /**
     * RPM package group.
     *
     * @defaultValue Derived from `deploy.categories`, or `Applications/System` when no category matches
     */
    group?: string | undefined;
    /**
     * Compression used for the RPM package payload.
     *
     * @defaultValue nFPM's default, `gzip`
     */
    compression?: "gzip" | "lzma" | "xz" | "zstd" | undefined;
    /**
     * Installation prefixes that the RPM package allows users to relocate.
     *
     * @defaultValue `[]`: the package is not relocatable
     */
    prefixes?: string[] | undefined;
    /**
     * Extra files that only the RPM package installs, keyed by absolute destination, without a `..` segment. Use it
     * for a destination outside `/usr`, which {@link DeployOptions.extraFiles} cannot reach. Each value takes the form
     * it has there. The package installs a file below `/etc` as a configuration file: an upgrade keeps the changes made
     * to it.
     *
     * @defaultValue `{}`
     * @example
     * ```ts
     * extraFiles: { "/etc/chromium/native-messaging-hosts/com.example.tasks.json": "data/com.example.tasks.json" },
     * ```
     */
    extraFiles?: Record<`/${string}`, string | DeployExtraFileOptions> | undefined;
};

/** The `deploy.appimage` options: AppImage file name, compression, update information and runtime. */
type DeployAppImageOptions = {
    /**
     * Output file name. With `updateInformation` for GitHub Releases, use only ASCII letters, digits, `.`, `-` and
     * `_`: GitHub can rename a file with any other character, and the AppImage can then not be updated.
     *
     * @defaultValue `<name>-<version>-<arch>.AppImage`, with spaces in the display name replaced by underscores,
     * such as `My_App-1.2.0-beta.1-x86_64.AppImage`. The binary name replaces a display name that has a character
     * other than spaces and those above
     */
    fileName?: string | undefined;
    /**
     * Compression explicitly requested from appimagetool.
     *
     * @defaultValue None: appimagetool's own default, as GTKX passes no `--comp`
     */
    compression?: "zstd" | undefined;
    /**
     * AppImage update information string embedded in the executable.
     *
     * @defaultValue None: the AppImage embeds no update information, as GTKX passes no `-u`
     */
    updateInformation?: string | undefined;
    /**
     * Custom AppImage runtime file path, resolved relative to the project root.
     *
     * @defaultValue A pinned `type2-runtime` release that `gtkx deploy` downloads and verifies against its
     * `sha256`
     */
    runtimeFile?: string | undefined;
};

/** The `deploy.flatpak.source` options: the Git revision a source-mode Flatpak builds. */
type DeployFlatpakSourceOptions = {
    /**
     * Public HTTP or HTTPS Git repository URL.
     *
     * @defaultValue The URL of the project's `origin` Git remote
     */
    url?: string | undefined;
    /**
     * Git tag to build, pinned to its commit when `commit` is omitted.
     *
     * @defaultValue The tag that points at `HEAD`, if any, when `commit` is also omitted
     */
    tag?: string | undefined;
    /**
     * Git commit to build.
     *
     * @defaultValue The commit of `tag`, or the current `HEAD` without one
     */
    commit?: string | undefined;
};

/** The `deploy.flatpak` options: runtime, sandbox permissions, build and distribution of the Flatpak. */
type DeployFlatpakOptions = {
    /**
     * Package local build output or build from a pinned Git source inside the SDK. A source build of an app that uses
     * Glitter also builds its GTK, libadwaita, Cairo and Pango from source, and GtkSourceView, VTE and libshumate if the
     * app uses them.
     *
     * @defaultValue `"prebuilt"`
     */
    mode?: "prebuilt" | "source" | undefined;
    /**
     * Flatpak runtime ID.
     *
     * @defaultValue `"org.gnome.Platform"`
     */
    runtime?: string | undefined;
    /**
     * Flatpak runtime branch.
     *
     * @defaultValue `"51"`, or in source mode with Glitter, the GNOME version of its release, such as `"50"`, which
     * is then the only version of `org.gnome.Platform` that `gtkx deploy` accepts
     */
    runtimeVersion?: string | undefined;
    /**
     * Build SDK ID.
     *
     * @defaultValue `"org.gnome.Sdk"`
     */
    sdk?: string | undefined;
    /**
     * Node.js SDK extension used in source mode.
     *
     * @defaultValue `"org.freedesktop.Sdk.Extension.node26"`
     */
    nodeExtension?: string | undefined;
    /**
     * Additional SDK extension IDs included in the build environment.
     *
     * @defaultValue `[]`
     */
    sdkExtensions?: string[] | undefined;
    /**
     * Optional Flatpak base application ID.
     *
     * @defaultValue None: the manifest has no `base`
     */
    base?: string | undefined;
    /**
     * Branch of the base application.
     *
     * @defaultValue None: the manifest has no `base-version`
     */
    baseVersion?: string | undefined;
    /**
     * Exported application branch.
     *
     * @defaultValue `"stable"`
     */
    branch?: string | undefined;
    /**
     * Sandbox permissions added to the defaults. A negation such as `--nosocket=fallback-x11` removes the
     * matching default.
     *
     * @defaultValue `[]`, on top of `--share=ipc`, `--socket=wayland`, `--socket=fallback-x11` and
     * `--device=dri`
     * @example
     * ```ts
     * finishArgs: ["--share=network", "--filesystem=xdg-documents"],
     * ```
     */
    finishArgs?: string[] | undefined;
    /**
     * Patterns added to the cleanup defaults. An empty array disables cleanup.
     *
     * @defaultValue `[]`, on top of `/include`, `/share/pkgconfig`, `*.la` and `*.a`, and in source mode with
     * Glitter, the typelibs of its libraries
     */
    cleanup?: string[] | undefined;
    /**
     * Additional shell commands appended to the application's Flatpak build commands.
     *
     * @defaultValue `[]`
     */
    buildCommands?: string[] | undefined;
    /**
     * Additional Flatpak manifest modules built before the application module, such as those of the libraries that the
     * runtime lacks. In source mode, codegen finds the GIR files that they install in `/app/share/gir-1.0`.
     *
     * With `future.v3ProjectModulePaths`, the paths in a module start at the project root.
     *
     * `gtkx deploy` keeps the modules that it built in `.gtkx/flatpak-builder`, and builds one again only when it, a
     * module before it or the SDK changed. A module with a source of the type `dir` always counts as changed.
     *
     * Without modules and `base`, `gtkx deploy` warns about each shared library that a library in `libraries` or a
     * packaged binary, such as a native addon, loads and that the runtime lacks. With `--print-manifests`, it does so
     * only when the runtime is installed.
     *
     * @defaultValue `[]`
     */
    modules?: unknown[] | undefined;
    /**
     * Git repository and revision used for source builds.
     *
     * @defaultValue `{}`: the `origin` remote at the tagged or current commit
     */
    source?: DeployFlatpakSourceOptions | undefined;
    /**
     * Package manager used for offline source builds.
     *
     * @defaultValue Detected from the first lockfile found: `pnpm-lock.yaml`, `yarn.lock`, then
     * `package-lock.json`
     */
    packageManager?: "npm" | "pnpm" | "yarn" | undefined;
    /**
     * Lockfile path relative to the project root.
     *
     * @defaultValue The package manager's standard lockfile, such as `pnpm-lock.yaml`
     */
    lockfile?: string | undefined;
    /**
     * Runtime repository URL embedded in the bundle.
     *
     * @defaultValue `"https://dl.flathub.org/repo/flathub.flatpakrepo"`
     */
    runtimeRepo?: string | undefined;
    /**
     * Emit a `.flatpak` bundle in addition to the local repository.
     *
     * @defaultValue `true`
     */
    shouldEmitBundle?: boolean | undefined;
    /**
     * Install the built application into the current user's Flatpak installation.
     *
     * @defaultValue `false`
     */
    shouldInstall?: boolean | undefined;
    /**
     * Allow flatpak-builder to use rofiles-fuse. Set to `false` where FUSE is unavailable.
     *
     * @defaultValue `true`
     */
    shouldUseRofilesFuse?: boolean | undefined;
};

/** The `deploy.signing.deb` options: the key and method that sign the Debian package. */
type DeployDebSigningOptions = {
    /**
     * PGP private key file used to sign the Debian package. If a passphrase protects the key, nFPM reads it from the
     * `NFPM_DEB_PASSPHRASE` environment variable, or from `NFPM_PASSPHRASE` when that is not set.
     */
    keyFile: string;
    /**
     * PGP signing key ID.
     *
     * @defaultValue nFPM's choice: the first subkey of `keyFile` that can sign
     */
    keyId?: string | undefined;
    /**
     * Debian package signing method.
     *
     * @defaultValue nFPM's default, `"debsign"`
     */
    method?: "debsign" | "dpkg-sig" | undefined;
    /**
     * Debian signature role.
     *
     * @defaultValue nFPM's default, `"origin"`
     */
    type?: "archive" | "maint" | "origin" | undefined;
    /**
     * Name and email address recorded as the signer.
     *
     * @defaultValue None: GTKX passes no `signer` to nFPM
     */
    signer?: string | undefined;
};

/** The `deploy.signing.rpm` options: the key that signs the RPM package. */
type DeployRpmSigningOptions = {
    /**
     * PGP private key file used to sign the RPM package. If a passphrase protects the key, nFPM reads it from the
     * `NFPM_RPM_PASSPHRASE` environment variable, or from `NFPM_PASSPHRASE` when that is not set.
     */
    keyFile: string;
    /**
     * PGP signing key ID.
     *
     * @defaultValue nFPM's choice: the first subkey of `keyFile` that can sign
     */
    keyId?: string | undefined;
};

/** The `deploy.signing.flatpak` options: the GPG key that signs the Flatpak repository commit. */
type DeployFlatpakSigningOptions = {
    /**
     * GPG key ID that signs the Flatpak repository commit. The bundle embeds its public key, so
     * `flatpak install --bundle` verifies the signature. If a passphrase protects the key, `gpg-agent` prompts for
     * it; for a build without a terminal, give it to the agent first with `gpg-preset-passphrase`.
     */
    gpgKeyId: string;
    /**
     * GPG home directory containing the signing key, passed to GPG as given.
     *
     * @defaultValue GPG's default, `$GNUPGHOME` or `~/.gnupg`
     */
    gpgHomeDir?: string | undefined;
};

/** The `deploy.signing.appimage` options: the GPG key that signs the AppImage. */
type DeployAppImageSigningOptions = {
    /**
     * GPG key ID used by appimagetool to sign the AppImage. If a passphrase protects the key, appimagetool reads it
     * from the `APPIMAGETOOL_SIGN_PASSPHRASE` environment variable; without the variable, `gpg-agent` prompts for it.
     */
    gpgKeyId: string;
};

/** The `deploy.signing` options: how each package format is signed. Formats without an entry stay unsigned. */
type DeploySigningOptions = {
    /**
     * AppImage signing options.
     *
     * @defaultValue None: `gtkx deploy` leaves this format unsigned
     */
    appimage?: DeployAppImageSigningOptions | undefined;
    /**
     * Debian package signing options.
     *
     * @defaultValue None: `gtkx deploy` leaves this format unsigned
     */
    deb?: DeployDebSigningOptions | undefined;
    /**
     * Flatpak bundle signing options.
     *
     * @defaultValue None: `gtkx deploy` leaves this format unsigned
     */
    flatpak?: DeployFlatpakSigningOptions | undefined;
    /**
     * RPM package signing options.
     *
     * @defaultValue None: `gtkx deploy` leaves this format unsigned
     */
    rpm?: DeployRpmSigningOptions | undefined;
};

/** The `deploy.relations` options: package relationships besides dependencies, for Debian and RPM. */
type DeployRelationsOptions = {
    /**
     * Recommended packages that extend the application's functionality.
     *
     * @defaultValue `{}`
     */
    recommends?: DeployPackageRelationOptions | undefined;
    /**
     * Suggested companion packages.
     *
     * @defaultValue `{}`
     */
    suggests?: DeployPackageRelationOptions | undefined;
    /**
     * Package names or capabilities supplied by this package.
     *
     * @defaultValue `{}`
     */
    provides?: DeployPackageRelationOptions | undefined;
    /**
     * Packages that cannot be installed alongside this package.
     *
     * @defaultValue `{}`
     */
    conflicts?: DeployPackageRelationOptions | undefined;
    /**
     * Packages whose files this package may replace.
     *
     * @defaultValue `{}`
     */
    replaces?: DeployPackageRelationOptions | undefined;
    /**
     * Debian packages made incompatible by installing this package. Debian packages only.
     *
     * @defaultValue `{}`
     */
    breaks?: DeployDebPackageRelationOptions | undefined;
    /**
     * Debian dependencies required before unpacking this package. Debian packages only.
     *
     * @defaultValue `{}`
     */
    preDepends?: DeployDebPackageRelationOptions | undefined;
};

/** The `deploy` options: application metadata, bundled runtime settings, and packaging options for `gtkx deploy`. */
type DeployOptions = {
    /**
     * Package formats to build. `gtkx deploy --target` overrides it.
     *
     * @defaultValue `["flatpak"]`
     */
    targets?: ("appimage" | "deb" | "flatpak" | "rpm")[] | undefined;
    /**
     * Target CPU architectures. `gtkx deploy --arch` overrides it. Only Debian and RPM packages can be built for
     * another architecture than the host's.
     *
     * @defaultValue The host architecture, `arm64` or `x64`
     */
    architectures?: ("arm64" | "x64")[] | undefined;
    /**
     * Deployment directory relative to the project root, with packages in its `out` directory. It must be below
     * the project root and outside `dist`, which holds the production build, and `.gtkx`, which GTKX reserves for
     * generated files. Each deployment replaces the directory, which must be empty or hold an earlier deployment.
     * `gtkx deploy --out` overrides it.
     *
     * @defaultValue `"build"`
     */
    outDir?: string | undefined;
    /**
     * Display name.
     *
     * @defaultValue The `package.json` name without its scope, title-cased with spaces for hyphens and
     * underscores, such as `Tasks App` for `@example/tasks-app`; or the last segment of the application ID
     */
    name?: string | undefined;
    /**
     * Generic application description shown by desktop launchers, such as `Text Editor`.
     *
     * @defaultValue None: the desktop entry has no `GenericName` key
     */
    genericName?: string | undefined;
    /**
     * Launcher command name, also used as the package name. A configured value is normalized the same way as the
     * default.
     *
     * @defaultValue The `package.json` name without its scope, lowercased with hyphens for other characters; or
     * the last segment of the application ID
     */
    binaryName?: string | undefined;
    /**
     * Application version. Deployment fails when neither this nor the `package.json` version is set.
     *
     * @defaultValue The `version` in `package.json`
     */
    version?: string | undefined;
    /**
     * Debian packaging revision and RPM release.
     *
     * @defaultValue `"1"`
     */
    release?: string | undefined;
    /**
     * Non-negative Debian and RPM version epoch.
     *
     * @defaultValue None: package metadata has no `epoch`
     */
    epoch?: number | undefined;
    /**
     * Single-line summary without a trailing period. Deployment fails when neither this nor the `package.json`
     * description is set.
     *
     * @defaultValue The first line of the `description` in `package.json`
     */
    summary?: string | undefined;
    /**
     * Long description as paragraphs.
     *
     * @defaultValue `deploy.summary` as the only paragraph, also when the array is empty
     */
    description?: string[] | undefined;
    /**
     * Search keywords included in the desktop entry and AppStream metadata.
     *
     * @defaultValue `[]`
     */
    keywords?: string[] | undefined;
    /**
     * Freedesktop application categories used by launchers, software centers, and package metadata. An AppImage and a
     * Flatpak need at least one, and a Flatpak needs one that names a purpose, such as `Utility`, and not only a
     * toolkit or desktop, such as `GTK`.
     *
     * @defaultValue `[]`
     * @example
     * ```ts
     * categories: ["Office", "ProjectManagement"],
     * ```
     */
    categories?: string[] | undefined;
    /**
     * Supported MIME types, combined with types from file associations and URL protocols.
     *
     * @defaultValue `[]`
     */
    mimeTypes?: string[] | undefined;
    /**
     * Developer identity and package maintainer details.
     *
     * @defaultValue `{}`: the details come from the `author` in `package.json`
     */
    developer?: DeployDeveloperOptions | undefined;
    /**
     * Application license as an SPDX expression. Deployment fails when neither this nor the `package.json`
     * license is set.
     *
     * @defaultValue The `license` in `package.json`
     */
    license?: string | undefined;
    /**
     * License file path relative to the project root, installed with the application.
     *
     * @defaultValue The first of `LICENSE`, `LICENSE.md`, `LICENSE.txt`, `COPYING` and `COPYING.md` in the
     * project root; none when no such file exists
     */
    licenseFile?: string | undefined;
    /**
     * SPDX license expression for the AppStream metadata.
     *
     * @defaultValue `"CC0-1.0"`
     */
    metadataLicense?: string | undefined;
    /**
     * Copyright notice.
     *
     * @defaultValue `Copyright © <year> <developer name>`, with the year of the build date
     */
    copyright?: string | undefined;
    /**
     * Application homepage URL.
     *
     * @defaultValue The `homepage` in `package.json`, if set
     */
    homepage?: string | undefined;
    /**
     * Additional AppStream links keyed by their purpose, such as `bugtracker` or `help`.
     *
     * @defaultValue `{}`
     * @example
     * ```ts
     * urls: { bugtracker: "https://github.com/example/tasks/issues" },
     * ```
     */
    urls?:
        | Partial<
              Record<
                  "bugtracker" | "contact" | "contribute" | "donation" | "faq" | "help" | "translate" | "vcs-browser",
                  string
              >
          >
        | undefined;
    /**
     * Screenshots for software centers. Each entry requires a `url` or `file`.
     *
     * @defaultValue `[]`
     */
    screenshots?: DeployScreenshotOptions[] | undefined;
    /**
     * Base URL for screenshot files.
     *
     * @defaultValue The raw file URL of the project's GitHub or GitLab `origin` remote on its default branch;
     * deployment fails without one when a screenshot sets `file`
     */
    screenshotBaseUrl?: string | undefined;
    /**
     * Primary branding colors included in AppStream metadata.
     *
     * @defaultValue None: the metadata has no `branding` element
     */
    branding?: DeployBrandingOptions | undefined;
    /**
     * OARS 1.1 content-rating attributes mapped to their intensities.
     *
     * @defaultValue `{}`: an empty OARS 1.1 rating, which declares no objectionable content
     * @example
     * ```ts
     * contentRating: { "social-chat": "intense" },
     * ```
     */
    contentRating?: Record<string, "intense" | "mild" | "moderate" | "none"> | undefined;
    /**
     * Release history for the AppStream metadata and the changelogs of the Debian package and the RPM, sorted newest
     * first. A `changelog.Debian.gz` that `extraFiles` installs for the Debian package replaces the generated one.
     *
     * @defaultValue One release for the application version, dated on the build day or by `SOURCE_DATE_EPOCH`
     */
    releases?: DeployReleaseOptions[] | undefined;
    /**
     * Application arguments included in the desktop entry's launch command. With `isDbusActivatable`, they reach only
     * an AppImage: a desktop starts any other package through its D-Bus service and ignores the launch command.
     *
     * @defaultValue `[]`
     */
    execArgs?: string[] | undefined;
    /**
     * Environment variables exported by the generated launcher. Keys must be POSIX environment names. Each value is
     * exported as written, without shell expansion.
     *
     * An AppImage sets `LD_LIBRARY_PATH` to `$ORIGIN`, the directory of the bundled Node.js, which holds the libatomic
     * that Node.js needs. Keep `$ORIGIN` in a value given here for that variable, or the AppImage does not start on a
     * system without libatomic.
     *
     * @defaultValue `{}`
     * @example
     * ```ts
     * launcherEnv: { GSK_RENDERER: "gl" },
     * ```
     */
    launcherEnv?: Record<string, string> | undefined;
    /**
     * Node.js flags placed before the application bundle in the generated launcher.
     *
     * @defaultValue `[]`
     * @example
     * ```ts
     * nodeFlags: ["--max-old-space-size=4096"],
     * ```
     */
    nodeFlags?: string[] | undefined;
    /**
     * File extensions and MIME types registered for the application. The desktop entry passes the files the user
     * opens to the application, which receives them in `onOpen` only with `Gio.ApplicationFlags.HANDLES_OPEN`;
     * without that flag, GLib refuses them and the application exits with status 1.
     *
     * @defaultValue `[]`
     */
    fileAssociations?: DeployFileAssociationOptions[] | undefined;
    /**
     * URL schemes handled by the application, registered as `x-scheme-handler` MIME types.
     *
     * @defaultValue `[]`
     */
    protocols?: string[] | undefined;
    /**
     * Desktop launcher actions keyed by action ID. With `isDbusActivatable`, the application must register an
     * `app.<id>` action for each one.
     *
     * @defaultValue `{}`
     * @example
     * ```ts
     * desktopActions: { today: { name: "Today", args: ["tasks://today"] } },
     * ```
     */
    desktopActions?: Record<string, DeployDesktopActionOptions> | undefined;
    /**
     * Additional desktop entry keys, overriding non-reserved generated values. `DBusActivatable` and `Version`
     * are rejected; use `deploy.isDbusActivatable` for D-Bus activation.
     *
     * An `X-Geoclue-Reason`, which GNOME Shell shows when the application asks for the user's location, is translated
     * from the catalogs in `po/`, as the generated `Name` and `Comment` are.
     *
     * `StartupWMClass` is the program name, which GTKX sets before the entry module runs: the last segment of the
     * production application ID, or of the `gtkx.translationDomain` that `package.json` declares. An application that
     * calls `GLib.setPrgname()` should set `StartupWMClass` to the name it passes, since GTK's X11 backend gives its
     * windows that class.
     *
     * @defaultValue `{}`
     */
    desktopEntry?: Record<string, string> | undefined;
    /**
     * Additional XML fragments appended to the AppStream component.
     *
     * @defaultValue `[]`
     */
    metainfoExtra?: string[] | undefined;
    /**
     * Enable D-Bus activation in the desktop entry and generate a session bus service file.
     *
     * @defaultValue `false`
     */
    isDbusActivatable?: boolean | undefined;
    /**
     * Extra files keyed by destination inside the install prefix, without a leading slash or a `..` segment.
     * Each value is a source path relative to the project root, or a {@link DeployExtraFileOptions} entry that
     * also sets the file mode. Each source must exist when deployment starts. A directory source installs every file
     * below it at the same path below the destination; without a mode, each file is executable when its source is.
     * A symbolic link that leads to a file of the same directory is installed as a link, and any other as a copy of
     * what it leads to. Deployment fails for a link that leads nowhere.
     * Every prebuilt package installs the `gtkx.node` of a helper command that `gtkx build --out` wrote for its own
     * architecture, and any other addon or library as it is. In an app that uses Glitter, it installs a link to the
     * app's Glitter in place of the helper's, unless the helper's has a file that the app's lacks, such as a library
     * that only the helper uses. A copy that stays is installed without its GIR files and typelibs.
     * Scripts installed this way, such as a helper command's launcher, can run the bundled Node.js runtime at
     * `lib/<binaryName>/node` in every prebuilt target and in source Flatpaks. An AppImage started through a link that
     * has the name of a program in `bin`, such as `tally-report`, starts that program instead of the app. To install a
     * file outside the prefix, use {@link DeployDebOptions.extraFiles} and {@link DeployRpmOptions.extraFiles}. Flatpak
     * and AppImage packages contain only their prefix.
     *
     * @defaultValue `{}`
     * @example
     * ```ts
     * extraFiles: { "share/tasks/templates": "data/templates" },
     * ```
     */
    extraFiles?: Record<string, string | DeployExtraFileOptions> | undefined;
    /**
     * Minimum runtime library versions keyed by GIR library ID. GTKX writes the minimums of `Gtk-4.0` and `Adw-1`
     * into the Debian and RPM package dependencies. It does not infer them from the app's code, so raise them when the
     * app uses a newer API. For any other library a deployment warns, and the package that ships it belongs in
     * `deploy.depends` with its version. With Glitter, the app includes GTK, libadwaita and those of its `libraries`
     * that Glitter has, and their minimums change nothing.
     *
     * @defaultValue `{}`: library dependencies have no version constraint
     * @example
     * ```ts
     * minimumLibraryVersions: { "Adw-1": "1.8", "Gtk-4.0": "4.20" },
     * ```
     */
    minimumLibraryVersions?: Record<string, string> | undefined;
    /**
     * Additional Debian and RPM dependencies merged with automatically detected dependencies.
     *
     * @defaultValue None: only the detected dependencies, such as `libgtk-4-1` on Debian, or the libraries that
     * Glitter needs when the app uses it
     */
    depends?: DeployPackageRelationOptions | undefined;
    /**
     * Additional package relationships for Debian and RPM.
     *
     * @defaultValue `{}`: no relations besides `depends`
     */
    relations?: DeployRelationsOptions | undefined;
    /**
     * Installation and removal scripts for Debian and RPM packages.
     *
     * @defaultValue `{}`: no maintainer scripts
     */
    scripts?: DeployScriptsOptions | undefined;
    /**
     * Node.js runtime bundled with prebuilt packages and launcher compile-cache settings.
     *
     * @defaultValue `{}`: a downloaded Node.js `26.15.1`, stripped, with the compile cache on
     */
    node?: DeployNodeOptions | undefined;
    /**
     * Overrides for executables used to build packages.
     *
     * @defaultValue `{}`: `gtkx deploy` downloads the pinned tools it needs
     */
    tools?: DeployToolsOptions | undefined;
    /**
     * Per-format package signing options.
     *
     * @defaultValue `{}`: every package is unsigned
     */
    signing?: DeploySigningOptions | undefined;
    /**
     * AppImage packaging options.
     *
     * @defaultValue `{}`
     */
    appimage?: DeployAppImageOptions | undefined;
    /**
     * Debian package metadata and compression options.
     *
     * @defaultValue `{}`
     */
    deb?: DeployDebOptions | undefined;
    /**
     * Flatpak runtime, sandbox, build, and distribution options.
     *
     * @defaultValue `{}`
     */
    flatpak?: DeployFlatpakOptions | undefined;
    /**
     * RPM package metadata and compression options.
     *
     * @defaultValue `{}`
     */
    rpm?: DeployRpmOptions | undefined;
};

const DEB_COMPRESSIONS = ["gzip", "none", "xz", "zstd"] as const;
const DEB_SIGN_METHODS = ["debsign", "dpkg-sig"] as const;
const DEB_SIGN_TYPES = ["archive", "maint", "origin"] as const;
const DEPLOY_ARCH_NAMES = ["arm64", "x64"] as const;
const DEPLOY_TARGET_NAMES = ["appimage", "deb", "flatpak", "rpm"] as const;
const FLATPAK_MODES = ["prebuilt", "source"] as const;
const NODE_SOURCES = ["download", "host", "path"] as const;
const OARS_INTENSITIES = ["intense", "mild", "moderate", "none"] as const;
const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn"] as const;
const RELEASE_TYPES = ["development", "snapshot", "stable"] as const;
const RELEASE_URGENCIES = ["critical", "high", "low", "medium"] as const;
const RPM_COMPRESSIONS = ["gzip", "lzma", "xz", "zstd"] as const;

const URL_KINDS = [
    "bugtracker",
    "contact",
    "contribute",
    "donation",
    "faq",
    "help",
    "translate",
    "vcs-browser",
] as const;

const BOOLEAN_ERROR = "must be a boolean";
const EPOCH_ERROR = "must be a non-negative integer";
const EXTRA_FILE_ERROR = "must be a source path or a { source, mode } entry";
const FILE_MODE_ERROR = "must be an octal file mode without setuid or setgid bits, such as 755";
const FILE_MODE_PATTERN = /^[0-7]{3,4}$/;
const FILE_MODE_RADIX = 8;
const PRIVILEGED_FILE_MODE_MASK = 0o6000;
const HEX_COLOR_ERROR = "must be a #rrggbb color";
const HEX_COLOR_PATTERN = /^#[\dA-Fa-f]{6}$/;
const KEY_FILE_ERROR = "must be a path to a PGP key file";
const KEY_ID_ERROR = "must be a PGP key id";
const LAUNCHER_ENV_ERROR = "must be a record of POSIX environment names to values without null bytes";
const LAUNCHER_ENV_NAME_ERROR = "must be a POSIX environment name";
const LAUNCHER_ENV_NAME_PATTERN = /^[A-Za-z_]\w*$/;
const MINIMUM_LIBRARY_VERSION_ERROR = "must be a version such as 4.18";
const MINIMUM_LIBRARY_VERSION_PATTERN = /^\d+(?:\.\d+)*$/;
const MINIMUM_LIBRARY_VERSIONS_ERROR = "must be a record of GIR library ids to a minimum version";
const NODE_FLAG_ERROR = "must be a Node.js flag beginning with a hyphen and containing no null bytes";
const LIBRARY_ID_ERROR = 'must be a GIR library identifier of the form "Name-Version", such as "Adw-1"';
const SCRIPT_ERROR = "must be a path to a shell script";
const SOURCE_PATH_ERROR = "must be a source path";
const SPDX_ERROR = "must be an SPDX license expression";
const URL_ERROR = "must be an absolute URL";
const VERSION_ERROR = "must be a version string";
const hexColorSchema = z.string({ error: HEX_COLOR_ERROR }).regex(HEX_COLOR_PATTERN, { error: HEX_COLOR_ERROR });

const minimumLibraryVersionSchema = z
    .string({ error: MINIMUM_LIBRARY_VERSION_ERROR })
    .regex(MINIMUM_LIBRARY_VERSION_PATTERN, { error: MINIMUM_LIBRARY_VERSION_ERROR });

const minimumLibraryVersionsSchema = z.record(girLibrary(LIBRARY_ID_ERROR), minimumLibraryVersionSchema, {
    error: MINIMUM_LIBRARY_VERSIONS_ERROR,
});

const relationsSchema = z.strictObject({
    deb: textList("Debian package relation", "must be an array of Debian package relations").optional(),
    rpm: textList("RPM package relation", "must be an array of RPM package relations").optional(),
}) satisfies z.ZodType<DeployPackageRelationOptions>;

const debRelationsSchema = z.strictObject({
    deb: textList("Debian package relation", "must be an array of Debian package relations").optional(),
}) satisfies z.ZodType<DeployDebPackageRelationOptions>;

const developerSchema = z.strictObject({
    id: text("must be a reverse-DNS developer id").optional(),
    name: text("must be a developer or organization name").optional(),
    email: text("must be an email address").optional(),
}) satisfies z.ZodType<DeployDeveloperOptions>;

const screenshotSchema = z
    .strictObject({
        url: url("must be an absolute URL to a PNG or JPEG").optional(),
        file: text("must be an image path relative to the project root").optional(),
        caption: text("must be a screenshot caption").optional(),
        isDefault: flag(BOOLEAN_ERROR).optional(),
    })
    .refine((entry) => entry.url !== undefined || entry.file !== undefined, {
        error: "must have either a `url` or a `file`",
    }) satisfies z.ZodType<DeployScreenshotOptions>;

const releaseSchema = z.strictObject({
    version: text(VERSION_ERROR),
    date: z.iso.date({ error: "must be an ISO date (YYYY-MM-DD)" }),
    type: z.enum(RELEASE_TYPES, { error: "must be one of development, snapshot, stable" }).optional(),
    urgency: z.enum(RELEASE_URGENCIES, { error: "must be one of critical, high, low, medium" }).optional(),
    notes: textList("release note paragraph", "must be an array of release note paragraphs").optional(),
    url: url(URL_ERROR).optional(),
}) satisfies z.ZodType<DeployReleaseOptions>;

const fileAssociationSchema = z.strictObject({
    extension: fileExtension("must be a file extension without a leading dot"),
    mimeType: text("must be a MIME type such as text/plain"),
    description: text("must be a description of the file type").optional(),
    icon: text("must be an icon name").optional(),
}) satisfies z.ZodType<DeployFileAssociationOptions>;

const desktopActionSchema = z.strictObject({
    name: text("must be an action name"),
    args: textList("argument", "must be an array of arguments appended to Exec").optional(),
    icon: text("must be an icon name").optional(),
}) satisfies z.ZodType<DeployDesktopActionOptions>;

const brandingSchema = z.strictObject({
    light: hexColorSchema,
    dark: hexColorSchema,
}) satisfies z.ZodType<DeployBrandingOptions>;

const extraFileSchema = z.strictObject({
    source: text(SOURCE_PATH_ERROR),
    mode: z
        .string({ error: FILE_MODE_ERROR })
        .regex(FILE_MODE_PATTERN, { error: FILE_MODE_ERROR })
        .refine((mode) => (Number.parseInt(mode, FILE_MODE_RADIX) & PRIVILEGED_FILE_MODE_MASK) === 0, {
            error: FILE_MODE_ERROR,
        })
        .optional(),
}) satisfies z.ZodType<DeployExtraFileOptions>;

const extraFileEntrySchema = z.union([text(SOURCE_PATH_ERROR), extraFileSchema], { error: EXTRA_FILE_ERROR });

const packageFilesSchema = absolutePathRecord(
    "must be an absolute destination path without a .. segment",
    extraFileEntrySchema,
    "must be a record of absolute destinations to source paths or { source, mode } entries",
);

const launcherEnvSchema = z.record(
    z.string({ error: LAUNCHER_ENV_NAME_ERROR }).regex(LAUNCHER_ENV_NAME_PATTERN, { error: LAUNCHER_ENV_NAME_ERROR }),
    z.string({ error: LAUNCHER_ENV_ERROR }).refine((value) => !value.includes("\0"), { error: LAUNCHER_ENV_ERROR }),
    { error: (issue) => (issue.code === "invalid_key" ? LAUNCHER_ENV_NAME_ERROR : LAUNCHER_ENV_ERROR) },
);

const nodeFlagsSchema = z.array(
    z
        .string({ error: NODE_FLAG_ERROR })
        .refine((value) => value.startsWith("-") && !value.includes("\0"), { error: NODE_FLAG_ERROR }),
    { error: "must be an array of Node.js flags" },
);

const nodeRuntimeSchema = z.strictObject({
    source: z.enum(NODE_SOURCES, { error: "must be one of download, host, path" }).optional(),
    version: text("must be a Node.js version such as 26.7.0").optional(),
    path: text("must be a path to a node binary").optional(),
    shouldStrip: flag(BOOLEAN_ERROR).optional(),
    shouldUseCompileCache: flag(BOOLEAN_ERROR).optional(),
}) satisfies z.ZodType<DeployNodeOptions>;

const scriptsSchema = z.strictObject({
    preInstall: text(SCRIPT_ERROR).optional(),
    postInstall: text(SCRIPT_ERROR).optional(),
    preRemove: text(SCRIPT_ERROR).optional(),
    postRemove: text(SCRIPT_ERROR).optional(),
}) satisfies z.ZodType<DeployScriptsOptions>;

const toolsSchema = z.strictObject({
    nfpm: text("must be an nFPM executable name or path").optional(),
}) satisfies z.ZodType<DeployToolsOptions>;

const debSchema = z.strictObject({
    packageName: text("must be a Debian package name").optional(),
    section: text("must be a Debian archive section").optional(),
    priority: text("must be a Debian priority").optional(),
    compression: z.enum(DEB_COMPRESSIONS, { error: "must be one of gzip, none, xz, zstd" }).optional(),
    fields: textRecord("must be a control field value", "must be a record of control field names to values").optional(),
    extraFiles: packageFilesSchema.optional(),
}) satisfies z.ZodType<DeployDebOptions>;

const rpmSchema = z.strictObject({
    packageName: text("must be an RPM package name").optional(),
    group: text("must be an RPM group").optional(),
    compression: z.enum(RPM_COMPRESSIONS, { error: "must be one of gzip, lzma, xz, zstd" }).optional(),
    prefixes: textList("prefix", "must be an array of relocation prefixes").optional(),
    extraFiles: packageFilesSchema.optional(),
}) satisfies z.ZodType<DeployRpmOptions>;

const appimageSchema = z.strictObject({
    fileName: text("must be an output file name").optional(),
    compression: z.literal("zstd", { error: "must be zstd" }).optional(),
    updateInformation: text("must be an AppImage update information string").optional(),
    runtimeFile: text("must be a path to an AppImage runtime file").optional(),
}) satisfies z.ZodType<DeployAppImageOptions>;

const flatpakSourceSchema = z.strictObject({
    url: url("must be an absolute git URL").optional(),
    tag: text("must be a git tag").optional(),
    commit: text("must be a git commit sha").optional(),
}) satisfies z.ZodType<DeployFlatpakSourceOptions>;

const flatpakSchema = z.strictObject({
    mode: z.enum(FLATPAK_MODES, { error: 'must be "prebuilt" or "source"' }).optional(),
    runtime: text("must be a runtime id").optional(),
    runtimeVersion: text('must be a runtime branch such as "51"').optional(),
    sdk: text("must be an SDK id").optional(),
    nodeExtension: text("must be a Node SDK extension id").optional(),
    sdkExtensions: textList("SDK extension id", "must be an array of SDK extension ids").optional(),
    base: text("must be a base app id").optional(),
    baseVersion: text("must be a base app version").optional(),
    branch: text("must be a branch name").optional(),
    finishArgs: textList("finish argument", "must be an array of flatpak finish arguments").optional(),
    cleanup: textList("cleanup pattern", "must be an array of cleanup patterns").optional(),
    buildCommands: textList("shell command", "must be an array of shell commands").optional(),
    modules: z.array(z.unknown(), { error: "must be an array of flatpak module objects" }).optional(),
    source: flatpakSourceSchema.optional(),
    packageManager: z.enum(PACKAGE_MANAGERS, { error: "must be one of npm, pnpm, yarn" }).optional(),
    lockfile: text("must be a path to a lockfile").optional(),
    runtimeRepo: url("must be an absolute .flatpakrepo URL").optional(),
    shouldEmitBundle: flag(BOOLEAN_ERROR).optional(),
    shouldInstall: flag(BOOLEAN_ERROR).optional(),
    shouldUseRofilesFuse: flag(BOOLEAN_ERROR).optional(),
}) satisfies z.ZodType<DeployFlatpakOptions>;

const debSigningSchema = z.strictObject({
    keyFile: text(KEY_FILE_ERROR),
    keyId: text(KEY_ID_ERROR).optional(),
    method: z.enum(DEB_SIGN_METHODS, { error: 'must be "debsign" or "dpkg-sig"' }).optional(),
    type: z.enum(DEB_SIGN_TYPES, { error: "must be one of archive, maint, origin" }).optional(),
    signer: text("must be a signer name and email").optional(),
}) satisfies z.ZodType<DeployDebSigningOptions>;

const rpmSigningSchema = z.strictObject({
    keyFile: text(KEY_FILE_ERROR),
    keyId: text(KEY_ID_ERROR).optional(),
}) satisfies z.ZodType<DeployRpmSigningOptions>;

const flatpakSigningSchema = z.strictObject({
    gpgKeyId: text("must be a GPG key id"),
    gpgHomeDir: text("must be a path to a GPG home directory").optional(),
}) satisfies z.ZodType<DeployFlatpakSigningOptions>;

const appimageSigningSchema = z.strictObject({
    gpgKeyId: text("must be a GPG key id"),
}) satisfies z.ZodType<DeployAppImageSigningOptions>;

const signingSchema = z.strictObject({
    appimage: appimageSigningSchema.optional(),
    deb: debSigningSchema.optional(),
    flatpak: flatpakSigningSchema.optional(),
    rpm: rpmSigningSchema.optional(),
}) satisfies z.ZodType<DeploySigningOptions>;

const extraRelationsSchema = z.strictObject({
    recommends: relationsSchema.optional(),
    suggests: relationsSchema.optional(),
    provides: relationsSchema.optional(),
    conflicts: relationsSchema.optional(),
    replaces: relationsSchema.optional(),
    breaks: debRelationsSchema.optional(),
    preDepends: debRelationsSchema.optional(),
}) satisfies z.ZodType<DeployRelationsOptions>;

const deploySchema = z.strictObject({
    targets: z
        .array(z.enum(DEPLOY_TARGET_NAMES, { error: "must be one of appimage, deb, flatpak, rpm" }), {
            error: "must be an array of deploy targets",
        })
        .optional(),
    architectures: z
        .array(z.enum(DEPLOY_ARCH_NAMES, { error: "must be one of arm64, x64" }), {
            error: "must be an array of deploy architectures",
        })
        .optional(),
    outDir: text("must be a directory path relative to the project root").optional(),
    name: text("must be the display name shown in the launcher").optional(),
    genericName: text("must be a generic application name").optional(),
    binaryName: text("must be a kebab-case command name").optional(),
    version: text(VERSION_ERROR).optional(),
    release: text("must be a packaging revision").optional(),
    epoch: z.int({ error: EPOCH_ERROR }).min(0, { error: EPOCH_ERROR }).optional(),
    summary: text("must be a single-line summary without a trailing period").optional(),
    description: textList("description paragraph", "must be an array of description paragraphs").optional(),
    keywords: textList("search keyword", "must be an array of search keywords").optional(),
    categories: textList("freedesktop category", "must be an array of freedesktop categories").optional(),
    mimeTypes: textList("MIME type", "must be an array of MIME types").optional(),
    developer: developerSchema.optional(),
    license: text(SPDX_ERROR).optional(),
    licenseFile: text("must be a path to a license file").optional(),
    metadataLicense: text(SPDX_ERROR).optional(),
    copyright: text("must be a copyright line").optional(),
    homepage: url(URL_ERROR).optional(),
    urls: z
        .partialRecord(z.enum(URL_KINDS), url(URL_ERROR), {
            error: "must be a record of AppStream url kinds to URLs",
        })
        .optional(),
    screenshots: z.array(screenshotSchema, { error: "must be an array of screenshots" }).optional(),
    screenshotBaseUrl: url("must be an absolute base URL").optional(),
    branding: brandingSchema.optional(),
    contentRating: z
        .record(z.string(), z.enum(OARS_INTENSITIES, { error: "must be one of intense, mild, moderate, none" }), {
            error: "must be a record of OARS 1.1 attribute ids to intensities",
        })
        .optional(),
    releases: z.array(releaseSchema, { error: "must be an array of releases" }).optional(),
    execArgs: textList("argument", "must be an array of arguments appended to Exec").optional(),
    launcherEnv: launcherEnvSchema.optional(),
    nodeFlags: nodeFlagsSchema.optional(),
    fileAssociations: z.array(fileAssociationSchema, { error: "must be an array of file associations" }).optional(),
    protocols: textList("URL scheme", "must be an array of URL schemes").optional(),
    desktopActions: z
        .record(z.string(), desktopActionSchema, { error: "must be a record of action ids to actions" })
        .optional(),
    desktopEntry: textRecord(
        "must be a desktop entry value",
        "must be a record of desktop entry keys to values",
    ).optional(),
    metainfoExtra: textList("AppStream XML fragment", "must be an array of AppStream XML fragments").optional(),
    isDbusActivatable: flag(BOOLEAN_ERROR).optional(),
    extraFiles: relativePathRecord(
        "must be a destination path inside the install prefix, without a leading slash or a .. segment",
        extraFileEntrySchema,
        "must be a record of prefix-relative destinations to source paths or { source, mode } entries",
    ).optional(),
    minimumLibraryVersions: minimumLibraryVersionsSchema.optional(),
    depends: relationsSchema.optional(),
    relations: extraRelationsSchema.optional(),
    scripts: scriptsSchema.optional(),
    node: nodeRuntimeSchema.optional(),
    tools: toolsSchema.optional(),
    signing: signingSchema.optional(),
    appimage: appimageSchema.optional(),
    deb: debSchema.optional(),
    flatpak: flatpakSchema.optional(),
    rpm: rpmSchema.optional(),
}) satisfies z.ZodType<DeployOptions>;

export {
    deploySchema,
    type DeployAppImageOptions,
    type DeployAppImageSigningOptions,
    type DeployBrandingOptions,
    type DeployDebOptions,
    type DeployDebPackageRelationOptions,
    type DeployDebSigningOptions,
    type DeployDesktopActionOptions,
    type DeployDeveloperOptions,
    type DeployExtraFileOptions,
    type DeployFileAssociationOptions,
    type DeployFlatpakOptions,
    type DeployFlatpakSigningOptions,
    type DeployFlatpakSourceOptions,
    type DeployNodeOptions,
    type DeployOptions,
    type DeployPackageRelationOptions,
    type DeployRelationsOptions,
    type DeployReleaseOptions,
    type DeployRpmOptions,
    type DeployRpmSigningOptions,
    type DeployScreenshotOptions,
    type DeployScriptsOptions,
    type DeploySigningOptions,
    type DeployToolsOptions,
};
