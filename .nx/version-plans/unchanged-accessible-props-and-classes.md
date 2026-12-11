---
__default__: patch
---

A re-render that leaves an element's props unchanged no longer writes its accessibility props or checks its `cssClasses`, and a declared class that GTK or app code removes comes back as soon as the widget reports the change.
