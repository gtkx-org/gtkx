---
__default__: patch
---

After an update, `relaunch()` starts the new version of an RPM, a Debian package and a Flatpak as its launcher does, with the new `launcherEnv` and `nodeFlags`. Variables that the app changed in `process.env` win over `launcherEnv`, also in an AppImage.
