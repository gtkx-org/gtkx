---
__default__: patch
---

`Vte.Terminal.getText`, `getTextRange` and `getTextIncludeTrailingSpaces` are no longer generated, because VTE returns `null` from them whenever it is given an attributes array; read the text with `getTextFormat` or `getTextRangeFormat` instead.
