---
__default__: patch
---

A second copy of `@gtkx/gi`, such as one a library bundled, now fails at load with an error naming both copies instead of replacing the app's classes, and `registerClass` names the class that already took a GType name.
