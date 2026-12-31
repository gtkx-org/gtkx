---
__default__: patch
---

A handler that calls `flushSync` while its widget reports a change is called once for that change. An `onNotifyX` or `onValueChanged` handler that did so could be called again with the value GTKX wrote, and hang the app.
