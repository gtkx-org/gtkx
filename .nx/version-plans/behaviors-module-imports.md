---
__default__: patch
---

GTKX loads the module that `elements.behaviors` names before any of the app's own modules, so it can import `@gtkx/react`, directly or through the modules it imports, such as a component library that exports its behaviors beside its components. Such an app no longer fails at startup in `gtkx dev`, `gtkx build`, `gtkx storybook` and Vitest.
