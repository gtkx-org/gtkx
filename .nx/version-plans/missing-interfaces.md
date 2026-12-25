---
__default__: patch
---

An app built with a newer GTK now starts on an older one that lacks some of its interfaces, such as an app built with GTK 4.22 on GTK 4.20, where calling a method of a missing interface throws. Production builds keep the classes and interfaces that an interface requires.
