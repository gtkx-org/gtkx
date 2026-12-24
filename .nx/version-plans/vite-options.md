---
__default__: minor
---

`vite.plugins` in `gtkx.config.ts` adds Vite plugins, such as the one for MDX, to `gtkx dev`, `gtkx build` and the Vitest plugin. GTKX now warns about a project's `vite.config.ts`, which it will ignore in 3.0 and already ignores with `future.v3IgnoredViteConfig`.
