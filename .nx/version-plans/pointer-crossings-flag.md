---
__default__: minor
---

New future flags let tests adopt what `@gtkx/testing` will do by default in GTKX 3: `v3PointerCrossings` makes every pointer helper move the pointer onto its target first, so hover handlers and `:hover` styling run; `v3RealKeyEvents` makes `userEvent.keyboard` hand each key to GTK as the compositor does; and `v3SpokenNames` names widgets as screen readers speak them.
