---
__default__: patch
---

Functions, virtual methods and record fields whose library metadata misdescribes them are no longer generated, among them `Gdk.Texture.download` (use `Gdk.TextureDownloader.downloadBytes`), `GObject.signalEmitv` (use `emit`) and `Gio.Application.addMainOptionEntries` (use `addMainOption`).
