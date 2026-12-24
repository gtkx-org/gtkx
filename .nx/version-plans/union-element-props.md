---
__default__: patch
---

Importing `@gtkx/jsx/adw` no longer makes TypeScript report TS2590 for `expect(() => createStackNavigator({ screens: {} }))`, or for generic components that pass on their React `ComponentProps`.
