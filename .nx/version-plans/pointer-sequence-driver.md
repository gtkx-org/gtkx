---
__default__: patch
---

`userEvent` pointer helpers now press, move and release like a real pointer: React renders between steps, and each step reaches the click, drag, long-press and swipe gestures on the widget and its ancestors in GTK's order, with `begin`, `end`, claims and button filters applied.
