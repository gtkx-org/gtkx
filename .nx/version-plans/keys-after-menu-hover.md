---
__default__: patch
---

After the pointer moves over an item of a popover menu, `userEvent.keyboard` and the other key helpers wait until GTK has given the item the focus. The item no longer takes the focus back from the one that a key moved it to.
