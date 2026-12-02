---
__default__: minor
---

Under `future.v3ControlledRestore`, development builds warn when an element passes a controlled prop, such as `text` or `active`, without a handler that reports the user's change, such as `onChanged` or `onNotifyText`: the user can no longer change that value. Elements the user cannot change anyway, such as an entry rendered `editable={false}` or an insensitive widget, stay quiet. They also warn, once per element type, when an element switches such a prop between given and left out while it stays mounted. Production builds and apps without the flag are unaffected.
