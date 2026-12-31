---
__default__: patch
---

Refs and effects can now focus a widget in a dialog that is opening. Dialogs inside an `InPortal` open over the window that shows its content, which stays visible when the later of two `OutPortal`s unmounts. A dialog inside another one opens on top of it, also when both mount together.
