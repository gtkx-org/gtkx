---
__default__: patch
---

Rendering the keyed `<GtkTextChildAnchor>` children of a `GtkTextBuffer` in a different order throws an error that an error boundary can catch, instead of dropping the moved anchor with its widget and putting later text edits one character off. Give an anchor that moves a new key so it is created anew.
