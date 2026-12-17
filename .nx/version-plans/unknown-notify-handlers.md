---
__default__: patch
---

Mistakes that GTKX dropped without a word now throw: an `onNotify…` handler for a property the element does not have, a prop that a page element such as `<GtkStackPage>` does not take, a change to a prop listed in `props.constructOnly`, and text rendered inside a page or a prop instead of a `<GtkLabel>` or `<GtkTextBuffer>`.
