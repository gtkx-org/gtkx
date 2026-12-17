---
__default__: patch
---

On Bun and Deno, GLib now gets a dispatch round on every event-loop turn while JavaScript keeps the loop busy, as on Node, so a frame clock keeps its full frame rate and `GLib.idleAdd` callbacks keep running. On Bun, `future.v3CollectWrappers` no longer slows down array operations.
