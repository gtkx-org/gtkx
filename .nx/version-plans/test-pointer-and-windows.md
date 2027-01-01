---
__default__: minor
---

With the new `future.v3MissedPressErrors` flag, `userEvent.click` rejects at a point where a user would press the widget behind. With `future.v3WindowActivation`, a click in an open window or its `present()` activates the window in tests, so keys go there.
