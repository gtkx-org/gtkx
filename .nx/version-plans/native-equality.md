---
__default__: patch
---

Vitest's equality assertions, such as `toEqual` and `toHaveBeenCalledWith`, now fail for the wrong native object, where any two compared as equal. Failure messages name a widget by its role and accessible name.
