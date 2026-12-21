---
title: "Updating GTKX"
description: "Move a GTKX project or workspace to a newer release with gtkx upgrade."
---

# Updating GTKX

GTKX packages are released together under one version and depend on that exact version of each other, so a project moves all of them at once. To move a project to the newest release on the dist-tag it follows, such as `latest`, run [`gtkx upgrade`](/guide/cli#gtkx-upgrade) from the project directory:

```bash
npx gtkx upgrade
```

[`gtkx dev`](/guide/cli#new-releases) tells you when a newer release is available on the dist-tag your project follows.

To move a 1.x project to 2.0, follow [Upgrading to 2.0](/guide/upgrading-to-2) instead.

Read the [changelog](https://github.com/gtkx-org/gtkx/releases) before you update: it lists each release's changes, with breaking changes apart. A prerelease can remove an API that an earlier prerelease added, as [Releases](/releases#prereleases) explains, along with how to pin an exact release.

## Removed in 2.7

GTKX 2.7 no longer generates `GstMpegts.Descriptor.parseAudioPreselectionList` and `parseAudioPreselectionDump`, because it cannot copy the records they list. Nothing replaces them.

It no longer generates these functions either, because the wrapper releases the value it holds. Delete the calls; nothing replaces them:

- `GioUnix.mountFree`
- `GIRepository.BaseInfo.clear`
- `GstMpegts.dvbComponentDescriptorFree`
- `GstRtsp.rtspRangeFree`
- `Gtk.targetTableFree` of GTK 3
- `Poppler.Page.freeAnnotMapping`, `freeFormFieldMapping`, `freeImageMapping`, `freeLinkMapping`, `freeTextAttributes` and `selectionRegionFree`
- `Soup.headerFreeParamList`

## What the command changes

The command rewrites every GTKX package version in the project, or in each package of its workspace, including pnpm catalog entries, and keeps their range operators. A `peerDependencies` range, such as a shared package's `@gtkx/react`, moves only when it does not accept the new version, so a range like `^1.6.0 || ^2.0.0` stays as written. It then installs and deduplicates with the project's package manager.

Before it changes any file, the command refuses a release older than the installed one, and a peer range it cannot rewrite that excludes the new version. To go back to an earlier release, restore `package.json` and the lockfile from version control.

When the install leaves some GTKX packages on another version, for example through a Yarn catalog, `overrides` or `resolutions`, the command fails and names them. Change those and install again.

<span id="release-days"></span>Before installing, the command exempts GTKX's own packages from the package manager's [release-age gate](/guide/cli#release-age-gates) at the project or workspace root, so a release published that day installs. If the install still fails, it restores each `package.json`, the lockfile and those settings, so the project stays on its previous release.

If you change the version of only some GTKX packages by hand, npm stops with `ERESOLVE`, and pnpm and Yarn warn about unmet peer dependencies. `gtkx dev`, `gtkx build` and the other project commands then warn that the installed GTKX packages are not all on one version. Run `gtkx upgrade` to move them together.

<span id="projects-on-2-0-0-beta-12-or-earlier"></span>A project on 2.0.0-beta.12 or earlier has a CLI without the `upgrade` command; see [Troubleshooting](/guide/troubleshooting#the-cli-has-no-upgrade-command).
