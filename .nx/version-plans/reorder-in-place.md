---
__default__: patch
---

Adding or moving a child of a `GtkOverlay`, `GtkFixed` or `GtkGrid` leaves its siblings in the window, so a `GtkGLArea` keeps its context, and a child stays mounted when the number of its siblings changes to or from one. Moved list rows and sidebar items stay selected.
