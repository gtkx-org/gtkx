---
__default__: patch
---

Production bundles no longer carry the development warnings of `@gtkx/react`, such as those about a window closed while the app still renders it or a single-child slot given several visible widgets, nor the code that only served them. Development builds warn as before.
