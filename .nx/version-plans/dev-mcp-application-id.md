---
__default__: patch
---

`gtkx dev` registers an app with the MCP server under the ID the running application has, such as a second entry's own `applicationId`, instead of the ID in `gtkx.config.ts`. An application without an ID is now registered too, under the configured ID.
