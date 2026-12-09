---
__default__: minor
---

GTKX packages declare the packages whose state or React contexts they share with the app as peer dependencies, so an app that also installs one directly no longer loads a second copy. `@gtkx/react` and `@gtkx/runtime` are peers of the packages built on them, and each wrapped library is a peer of its wrapper: `react-hook-form` from 7.55 for `@gtkx/forms`, `i18next` 27 and `react-i18next` 18 for `@gtkx/i18n`, `@react-navigation/core` from 7.22 for `@gtkx/navigation`, and `@react-spring/core` and `@react-spring/shared` 10 for `@gtkx/animated`. npm, pnpm and Bun install missing peers on their own; with Yarn, add them to the app.

GTKX packages now require the exact release of each other instead of a `^` range. Move them together with `gtkx upgrade`: when only some of them change, npm stops with `ERESOLVE`, pnpm and Yarn warn about unmet peers, and `gtkx dev` names the packages on another version. `gtkx upgrade` refuses a release older than the installed one, and the error for a second copy of `@gtkx/runtime` names the version and directory of both copies.
