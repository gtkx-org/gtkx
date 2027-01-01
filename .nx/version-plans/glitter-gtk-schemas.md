---
__default__: patch
---

An app that uses Glitter now reads GTK's settings schemas, such as `org.gtk.gtk4.Settings.FileChooser`, from Glitter, so a `gsettings:` import of one works on a system without GTK 4.
