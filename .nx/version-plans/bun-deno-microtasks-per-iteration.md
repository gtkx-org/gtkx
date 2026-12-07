---
__default__: patch
---

On Bun and Deno, GTKX now runs the microtasks a callback queues before the next GLib main-loop iteration, as it does on Node, so React commits a key press before the next key press that arrived with it is handled, and no keystroke is lost.
