---
__default__: patch
---

An error for an argument a native call rejects now names the C function and the parameter, as in `gtk_widget_set_size_request: argument "height"`, and its stack starts at the line that made the call.
