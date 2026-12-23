---
__default__: patch
---

`userEvent.type` and `userEvent.keyboard` now send every key to the widget that has the focus by then, also after a key removes the focused field. `keyboard` takes `{{` for a literal `{`, and throws on an unclosed brace.
