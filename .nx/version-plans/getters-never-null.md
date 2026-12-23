---
__default__: patch
---

Under `future.v3NullableGetters`, getters that never return `NULL`, such as `Adw.TabPage.getChild` and `NM.Client.getDevices`, are typed without `null`. `Gtk.FontDialogButton.getFontDesc` is typed without it in every project.
