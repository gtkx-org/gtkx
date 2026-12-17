---
__default__: patch
---

`userEvent.keyboard` now gives key controllers the key's keycode, event and held modifiers, reaches `GtkEventControllerLegacy` handlers, and stops a release at the controller that handled the press. `userEvent.type` replaces a selection in one step, as a key press does, and `userEvent.paste` emits `paste-clipboard`, as Ctrl+V does.
