---
__default__: patch
---

`gtkx dev` and `gtkx storybook` load your modules again once you create a file that one of them could not import, also when that is not the module you saved, or when it imports the file by an alias or with `?raw` or `?url`.
