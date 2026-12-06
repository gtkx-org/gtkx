---
__default__: patch
---

`gtkx upgrade` now refuses a release older than the installed one before it changes any file. It also refuses a peer range it cannot move that excludes the new release before writing, instead of after the install.
