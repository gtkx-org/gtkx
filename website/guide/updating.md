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

Read the [changelog](https://github.com/gtkx-org/gtkx/releases) before you update: it lists each release's changes, with breaking changes apart. A prerelease can remove an API that an earlier prerelease added, as [Releases](/releases#prereleases) explains, along with how to pin an exact release. A security fix can change or remove an API in a [minor release](/releases#deprecations); the sections below list what to change.

## Removed in 2.7.2

GTKX 2.7.2 no longer generates `HarfBuzz.bufferDeserializeGlyphs` and `bufferDeserializeUnicode`, because they return an address inside the text they are given. Nothing replaces them.

## Removed in 2.7

GTKX 2.7 no longer generates `GstMpegts.Descriptor.parseAudioPreselectionList` and `parseAudioPreselectionDump`, nor the function form `GstMpegts.descriptorParseAudioPreselectionDump`, because it cannot copy the records they list. Nothing replaces them.

It no longer generates these functions either, because the wrapper releases the value it holds. Delete the calls; nothing replaces them:

- `GioUnix.mountFree`
- `GIRepository.BaseInfo.clear`
- `GstMpegts.dvbComponentDescriptorFree`
- `GstRtsp.rtspRangeFree`
- `Gtk.targetTableFree` of GTK 3
- `Poppler.Page.freeAnnotMapping`, `freeFormFieldMapping`, `freeImageMapping`, `freeLinkMapping`, `freeTextAttributes` and `selectionRegionFree`
- `Soup.headerFreeParamList`

## Removed in 2.2

GTKX 2.2 changed and removed these APIs to fix [GHSA-cwg3-qj6g-x67g](https://github.com/gtkx-org/gtkx/security/advisories/GHSA-cwg3-qj6g-x67g) in the generated bindings and [GHSA-v3f3-r3mw-6gp4](https://github.com/gtkx-org/gtkx/security/advisories/GHSA-v3f3-r3mw-6gp4) in `@gtkx/gl`:

| API                                                                                                                                 | What to change                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GLib.Variant.parse`                                                                                                                | Pass only the type and the text. It parses the whole text.                                                                                                          |
| Functions that keep a string without copying it, such as `setStaticMetadata` of `Gst.ElementClass`                                  | Call the function that copies it, such as `setMetadata`.                                                                                                            |
| `getTexImage`                                                                                                                       | Call `getnTexImage` or `getTextureImage`, which take the destination's size.                                                                                        |
| `getCompressedTexImage`                                                                                                             | Call `getnCompressedTexImage` or `getCompressedTextureImage`, which take the destination's size.                                                                    |
| `mapBuffer`, `mapBufferRange`, `mapNamedBuffer`, `mapNamedBufferRange`, and the types `GLpointer` and `MapBufferAccessMask`         | Write and read the buffer with `bufferSubData` and `getBufferSubData`.                                                                                              |
| `drawTransformFeedback`, `drawTransformFeedbackInstanced`, `drawTransformFeedbackStream` and `drawTransformFeedbackStreamInstanced` | Call `drawArrays` or `drawArraysInstanced`. The vertex count is the result of a `TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN` query times the vertices of each primitive. |

The [GHSA-cwg3-qj6g-x67g](https://github.com/gtkx-org/gtkx/security/advisories/GHSA-cwg3-qj6g-x67g) advisory covers the other generated functions that 2.2 changed or removed, and what to use instead.

## What the command changes

The command rewrites every GTKX package version in the project, or in each package of its workspace, including pnpm and Yarn catalog entries, and keeps their range operators. Where a range would select a release newer than the one you name, as `^2.4.0` does once 2.5 is out, the command writes the exact version instead. A `peerDependencies` range, such as a shared package's `@gtkx/react`, moves only when it does not accept the new version, so a range like `^1.6.0 || ^2.0.0` stays as written. It then installs and deduplicates with the project's package manager.

npm and pnpm install the peer dependencies of GTKX packages, such as `react-hook-form` for `@gtkx/forms`, on their own, but Yarn does not. In a Yarn project, the command adds each one that a `package.json` lacks, with the range the GTKX package declares.

Before it changes any file, the command refuses a release older than the installed one, and a peer range it cannot rewrite that excludes the new version. It also refuses a release that is still being published, because its packages reach the registry one at a time; try again once they are all there. To go back to an earlier release, restore `package.json` and the lockfile from version control.

When the install leaves some GTKX packages on another version, for example through `overrides`, `resolutions` or a library that depends on GTKX, the command fails and names them. Change those, or list the packages in `package.json` at the new version, and run it again.

<span id="release-days"></span>Before installing, the command exempts GTKX's own packages from the package manager's [release-age gate](/guide/cli#release-age-gates) at the project or workspace root, so a release published that day installs. If the upgrade still fails, it restores each `package.json`, the lockfile and those settings, and installs the previous packages again if they were replaced, so the project stays on its previous release.

If you change the version of only some GTKX packages by hand, npm stops with `ERESOLVE`, and pnpm and Yarn warn about unmet peer dependencies. `gtkx dev`, `gtkx build` and the other project commands then warn that the installed GTKX packages are not all on one version. Run `gtkx upgrade` to move them together.

<span id="projects-on-2-0-0-beta-12-or-earlier"></span>A project on 2.0.0-beta.12 or earlier has a CLI without the `upgrade` command; see [Troubleshooting](/guide/troubleshooting#the-cli-has-no-upgrade-command).
