---
__default__: minor
---

Vitest's coverage report no longer counts the checks that the React Compiler adds to components. Set `ignoreCompilerNodes` from `@gtkx/cli/vitest-plugin` as `coverage.ignoreNode` in a workspace whose root configuration does not use the plugin.
