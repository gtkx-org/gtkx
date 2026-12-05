---
__default__: patch
---

The peer dependency ranges of the wrapped libraries start at the oldest release GTKX works with, so an application that stays on an older release of the same major gets no peer conflict: `@gtkx/forms` accepts `react-hook-form` from 7.55, `@gtkx/i18n` accepts any `i18next` 27 and `react-i18next` 18, `@gtkx/navigation` accepts `@react-navigation/core` from 7.22, and `@gtkx/animated` accepts any `@react-spring/core` and `@react-spring/shared` 10.
