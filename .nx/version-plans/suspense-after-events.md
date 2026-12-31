---
__default__: patch
---

Many components that suspend at once after a `userEvent` or `fireEvent` call no longer stay on their `Suspense` fallback once their data has arrived.
