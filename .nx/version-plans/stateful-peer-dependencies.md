---
__default__: minor
---

GTKX packages declare the packages whose state or React contexts they share with the application as peer dependencies, so an application that also installs one directly no longer risks loading a second copy that sees none of that state. `@gtkx/react` and `@gtkx/runtime` are now peers of the packages built on them, and the wrapped libraries are peers of their wrappers: `react-hook-form` of `@gtkx/forms`, `i18next` and `react-i18next` of `@gtkx/i18n`, `@react-navigation/core` of `@gtkx/navigation`, and `@react-spring/core` and `@react-spring/shared` of `@gtkx/animated`. npm, pnpm and Bun install missing peers on their own; with Yarn, add them to the application:

```bash
npm install @gtkx/forms react-hook-form@^7
npm install @gtkx/i18n i18next@^27 react-i18next@^18
npm install @gtkx/navigation @react-navigation/core@^7
npm install @gtkx/animated @react-spring/core@^10 @react-spring/shared@^10
```
