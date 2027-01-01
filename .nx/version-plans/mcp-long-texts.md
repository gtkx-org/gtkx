---
__default__: patch
---

`gtkx_query_widgets` and `gtkx_get_widget_props` now shorten names and texts above 1000 characters, unless `maxTextLength` asks for more. An answer too large for an MCP client is now an error and no longer ends the connection.
