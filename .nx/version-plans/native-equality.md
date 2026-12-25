---
__default__: patch
---

Vitest's equality assertions, such as `toEqual` and `toHaveBeenCalledWith`, now fail for the wrong native object, where any two compared as equal. `toHaveTextContent` ignores placeholders and matches `""` only when there is no text, and `toHaveValue` and `toHaveAccessibleProperty` take asymmetric matchers.
