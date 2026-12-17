---
__default__: patch
---

`show` from `useToast` no longer warns, or throws under `future.v3ToastShowErrors`, when its `ToastProvider` has unmounted, such as when a save fails after its window closes.
