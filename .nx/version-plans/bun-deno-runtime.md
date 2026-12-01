---
__default__: minor
---

Production builds from `gtkx build` run on Bun and Deno as well as Node.js: `bun dist/bundle.mjs` and `deno run --allow-all dist/bundle.mjs` start the application, with GTK still running only on the main thread. The build loads its native addon through a path relative to each chunk, so Bun's `bun compile` can embed it in a standalone executable for applications without imported assets or settings schemas. The CLI, development server, tests and `gtkx deploy` stay on Node.js. See "Run with Bun or Deno" in the Deploying guide for the known limitations.
