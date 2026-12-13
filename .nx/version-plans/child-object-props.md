---
__default__: patch
---

Props that hold an object a container creates for its child, such as `selectedPage` on `AdwTabView`, now take only an instance: their types leave out elements, and an element given there throws an error that says to pass the instance that the page element's ref receives.
