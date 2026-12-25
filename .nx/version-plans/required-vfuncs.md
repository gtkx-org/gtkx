---
__default__: minor
---

`registerClass` refuses a subclass whose parent requires a virtual function that JavaScript cannot implement, such as a direct subclass of `Gio.DBusInterfaceSkeleton` or `Soup.Auth`. Updating GTKX lists the classes and what to use instead.
