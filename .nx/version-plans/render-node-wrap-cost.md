---
__default__: patch
---

Wrapping a render node that a call returns, such as the result of `Gsk.ColorNode.new`, now takes less CPU, so snapshots that build many nodes per frame are cheaper.
