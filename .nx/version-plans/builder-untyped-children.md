---
__default__: minor
---

`GtkHeaderBar`, `AdwHeaderBar` and `GtkActionBar` pack their `children` at the start, and `AdwActionRow`, its subclasses such as `AdwSwitchRow`, and `AdwEntryRow` add theirs as suffixes, as GtkBuilder does with an untyped `<child>`. These elements previously rejected children.
