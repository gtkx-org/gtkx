---
__default__: minor
---

A GTKX MCP server started inside a project sends a tool call without `applicationId` only to that project's app, and fails with an error naming the project when that app is not running. A second MCP server no longer exits at startup: its widget tools take over the app socket when the first server stops. `gtkx_take_screenshot` without a `windowId` captures the active or first shown window instead of failing on a hidden one, and the API reference tools find the names that bindings add beyond their GIR, such as `GObject.TYPE_STRING`.
