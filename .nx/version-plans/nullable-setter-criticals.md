---
__default__: patch
---

Setters, properties and props that their library refuses `null` for, such as `Adw.AlertDialog.setHeading` and `Gio.Notification.setBody`, no longer take `null`, so a call that logged a critical and did nothing is now a type error.
