---
__default__: patch
---

A closure that a function returns floating, such as `Gtk.Builder.createClosure()`, is now released once nothing holds it, so the function it runs no longer stays in memory for the life of the process.
