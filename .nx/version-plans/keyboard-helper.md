---
__default__: patch
---

`userEvent.type` and `userEvent.keyboard` now send every key to the widget that has the focus by then, also in a dialog that has just opened, and commit the state that each key set before the next one. `keyboard` takes `{{` for a literal `{` and throws on an unclosed brace, and `act` warns when it is not awaited.
