---
__default__: minor
---

`@gtkx/components` adds `ToastOverlay`, which renders an `AdwToastOverlay` and registers it with the nearest `ToastProvider`, so `useToast()` works without creating a ref and passing it around. `ToastProvider`'s `overlayRef` prop is deprecated and will be removed in 3.0: render `ToastOverlay` in place of `AdwToastOverlay` and pass no ref.
