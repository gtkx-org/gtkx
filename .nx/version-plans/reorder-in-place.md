---
__default__: patch
---

Adding or moving a child of a `GtkOverlay`, `GtkFixed` or `GtkGrid` leaves its siblings in the window, so a `GtkGLArea` keeps its context. Constraint layouts keep their other constraints and guides, and moved list rows and sidebar items stay selected.
