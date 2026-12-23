---
__default__: patch
---

Stack and split view screens stay mounted when `headerShown` changes, so a screen can hide its own header with `setOptions`. A `usePreventRemove` callback can open a screen without an Adwaita critical, and `popToTopOnBlur` leaves a stack on its first screen alone.
