---
__default__: patch
---

When a render changes props and handlers together, signals that writing the props emits, such as a spin button's `output`, now reach that render's handlers instead of the previous ones.
