---
__default__: patch
---

A hidden `<Activity>` and a suspended `<Suspense>` now hide everything inside them, such as text, menu items and columns, and an Adwaita dialog that they show again takes the focus and closes on Escape. Replacing the content of the shown `GtkNotebook` or `GtkAssistant` page no longer switches pages.
