---
__default__: patch
---

Functions of a namespace with several shared libraries, such as `EDataServer-1.2`, are found in whichever library has them. `gtkx deploy` requires each of those libraries that no other one links.
