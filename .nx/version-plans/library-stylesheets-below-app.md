---
__default__: minor
---

The stylesheets that component libraries import, from the workspace or from a registry, now rank below the app's, as Adwaita's do: an app rule overrides a library rule whatever the order of their imports and their specificity. A library rule that used to win over an app rule, because it was more specific or its stylesheet loaded later, now loses to it; remove the app rule if the library's should apply.
