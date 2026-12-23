---
__default__: patch
---

List views paint the right rows in the frame that scrolls to them, and a list cell takes about half the memory. `DropDown` renders its popup rows again only when they change, and logs no false warning in a hidden `Activity`.
