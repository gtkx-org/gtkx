---
__default__: minor
---

Each GTKX element renders as a single React component named after its JSX name, such as `GtkButton`, instead of a named component above an internal `Element`. React DevTools shows one component per element, picking a widget selects that element, and rendering uses one fiber fewer per element.
