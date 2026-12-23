---
__default__: patch
---

The MCP server keeps answering while it loads a project's API reference, so an app that starts or restarts under `gtkx dev` in that time registers at once.
