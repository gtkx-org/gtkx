---
__default__: patch
---

`userEvent` helpers now commit the state that each key or click set before the next one, and resolve while a handler keeps setting state. Overlapping MCP requests no longer stop the app's updates, and `act` warns when it is not awaited.
