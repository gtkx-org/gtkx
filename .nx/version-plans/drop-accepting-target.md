---
__default__: patch
---

`userEvent.drop` and `userEvent.dragAndDrop` now deliver a drop only to the first drop target under the point that accepts the content, converted to the type that target asks for, so a target that does not accept it passes it on to an outer one.
