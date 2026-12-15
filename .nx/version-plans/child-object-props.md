---
__default__: patch
---

Props that hold an object a container creates for its child, such as `selectedPage` on `AdwTabView`, now take only an instance, the one the page element's ref receives: their types leave out elements.
