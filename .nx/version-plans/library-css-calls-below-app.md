---
__default__: minor
---

The styles that component libraries add with `css` and `injectGlobal` now rank below the app's, as their imported stylesheets do, so an app rule that used to lose to a more specific or later library rule now wins.
