---
__default__: patch
---

When a container cannot place a child, or shows only the last of several, the development error or warning now names only the slots GTKX places that child in, never a prop such as `focusWidget`, `defaultWidget` or `keyCaptureWidget` that refers to a widget shown elsewhere. A child of the wrong type in a slot such as `controllers` or `suffix` is reported with the type that slot takes, and the error says when the child belongs among the element's children.
