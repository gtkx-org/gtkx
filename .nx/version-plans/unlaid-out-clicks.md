---
__default__: patch
---

`userEvent` pointer helpers now wait until GTK has laid out the widget, so a click on a menu button that has just appeared opens it. They reject for a widget that gets no size, which no pointer can reach.
