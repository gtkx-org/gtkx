---
__default__: minor
---

An interface's methods are now on its prototype, so `Gio.ActionGroup.prototype.activateAction.call(applicationWindow, "save", null)` calls the interface's method even where the class inherits a method of the same name.
