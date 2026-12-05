---
__default__: minor
---

A GTKX MCP server started inside a project now sends a tool call without `applicationId` only to that project's app, and the call fails with an error naming the project when its app is not running, instead of reaching another project's app. A second MCP server no longer exits at startup: its API reference tools work at once, and its widget tools report that another server owns the app socket until that server stops, then take the socket over.
