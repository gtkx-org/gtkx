---
__default__: patch
---

On Bun and Deno, a `GLib.idleAdd` callback now keeps running while the event loop is busy and a frame clock runs JavaScript every frame, as it does on Node, instead of stopping until the event loop goes quiet.
