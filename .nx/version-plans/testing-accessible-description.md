---
__default__: patch
---

`toHaveAccessibleDescription` now reads the description screen readers convey: the one GTK computes, so a spin row's field takes the row's tooltip and a switch or combo row's tooltip is not reported, or else the names of the `accessibleDescribedBy` targets.
