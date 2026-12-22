---
__default__: patch
---

A `useSignal` handler and a shortcut callback now see the state that the previous event set, even when key presses come close together. A signal emitted while React renders no longer makes `useSignal` throw.
