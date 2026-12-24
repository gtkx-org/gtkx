---
__default__: minor
---

New projects render in React's Strict Mode, and `configure({ isReactStrictMode: true })` turns it on for a test suite. Their `typecheck` script now covers `.storybook/` and tests added later; in an existing project, add `.storybook/**/*` to `include` in `tsconfig.json`.
