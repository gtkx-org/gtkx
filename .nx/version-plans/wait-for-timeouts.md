---
__default__: patch
---

`waitFor` now rejects with its callback's last error, so a failing assertion keeps its diff, and resolves with a call that succeeds after the timeout, so a slow `findBy*` or MCP widget query no longer reports a missing widget.
