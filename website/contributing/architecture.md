---
title: "Architecture"
description: "How GTKX's packages, generated bindings, React renderer, TypeScript runtime, and Rust native bridge fit together, and the tools that build them."
---

# Architecture

GTKX runs React in Node.js and renders through native Adwaita and GTK4 objects. React owns state and reconciliation; native libraries supply application structure, widgets, layout, input, accessibility, and rendering.

## The core layers

[Packages](#packages) lists package responsibilities, and [Tools](#tools) the tools that build, lint, test, and document them. At runtime, a JSX update follows this path:

```text
Application components
        ↓
Generated @gtkx/jsx elements
        ↓
@gtkx/react renderer
        ↓
Generated @gtkx/gi methods
        ↓
@gtkx/runtime
        ↓
@gtkx/native
        ↓
Native libraries
```

The [renderer](https://github.com/gtkx-org/gtkx/tree/main/packages/react) translates React commits into native operations. Generated methods supply signatures to the [runtime](https://github.com/gtkx-org/gtkx/tree/main/packages/runtime), which converts values and calls the [native bridge](https://github.com/gtkx-org/gtkx/tree/main/packages/native).

GI bindings also work without React: generated functions and classes call the runtime themselves, and GObject subclasses register through `registerClass` from `@gtkx/runtime` (see [Subclassing](/guide/subclassing)). Component libraries build on JSX and GI APIs and do not depend on how native pointers are represented.

## Packages

All paths below are relative to the repository root. Package names normally match their directory under `packages/`; `packages/create-gtkx` publishes as `create-gtkx`. The map describes current package contents; [Development Principles](/contributing/principles) defines their required boundaries. Dependency ranges are in [package manifests](https://github.com/gtkx-org/gtkx/tree/main/packages) and the shared [pnpm catalog](https://github.com/gtkx-org/gtkx/blob/main/pnpm-workspace.yaml). The pnpm and Cargo lockfiles record the resolved dependency versions.

### Core and generation

| Package         | Responsibility                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `@gtkx/native`  | Rust addon and JavaScript bootstrap for calls into native libraries, object lifetimes, callbacks, and main-context integration. |
| `@gtkx/runtime` | Object wrappers, value conversion, signals, and GObject class registration for generated bindings.                              |
| `@gtkx/codegen` | Parses GIR and Khronos metadata and generates bindings, JSX definitions, and reference documentation.                           |
| `@gtkx/config`  | Loads and validates project configuration and supplies element and prop mappings.                                               |
| `@gtkx/react`   | React renderer, native element tree, application roots, portals, and integration with GTKX configuration and runtime.           |
| `@gtkx/utils`   | Shared utilities used across the runtime and toolchain.                                                                         |

### Application libraries

| Package            | Responsibility and upstream foundation                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `@gtkx/components` | Collection views, dropdowns, combo rows, and toast helpers built on the GTKX renderer.                                      |
| `@gtkx/navigation` | Stack, tab, tab view, drawer, and split-view navigators, using React Navigation's core and routers with Adwaita containers. |
| `@gtkx/forms`      | React Hook Form integration for native controls.                                                                            |
| `@gtkx/animated`   | React Spring integration with the native frame clock.                                                                       |
| `@gtkx/css`        | CSS-in-JS using Emotion serialization and PostCSS, installed into GTK's CSS system.                                         |
| `@gtkx/i18n`       | i18next and react-i18next integration with GNU gettext catalogs.                                                            |
| `@gtkx/cairo`      | Typed wrappers around Cairo drawing APIs.                                                                                   |
| `@gtkx/gl`         | Generated OpenGL 4.6 core bindings and shader diagnostics.                                                                  |

### Development and verification

| Package           | Responsibility                                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `@gtkx/cli`       | The [`gtkx` commands](/guide/cli) for development, builds, code generation, deployment, and upgrades; integrates Vite with the native runtime. |
| `create-gtkx`     | Interactive and noninteractive project scaffolding and starter templates.                                                                      |
| `@gtkx/storybook` | Native story explorer, controls, actions, and reusable Component Story Format fixtures.                                                        |
| `@gtkx/mcp`       | MCP server for generated references, live widget inspection, and application interaction.                                                      |
| `@gtkx/testing`   | Rendering, accessible widget queries, user input, assertions, and screenshots for tests.                                                       |
| `@gtkx/vitest`    | Worker preload and isolated headless display and session-bus infrastructure.                                                                   |
| `@gtkx/e2e`       | Private integration suite spanning the renderer, generated bindings, runtime, native bridge, and testing APIs.                                 |

[`examples/`](https://github.com/gtkx-org/gtkx/tree/main/examples) contains runnable applications, the GTK and Adwaita demos, and native stories. Examples consume workspace packages. `tutorial/` is outside the pnpm workspace so the tutorial can also verify installation and execution as an external consumer.

## Generation and execution

GTKX reads [GObject Introspection](https://gi.readthedocs.io/en/latest/) Repository (GIR) files during code generation, before the application runs.

```text
 GIR libraries + element configuration
                   ↓
             @gtkx/codegen
                   ↓
@gtkx/gi + @gtkx/jsx + project reference
```

During generation, `@gtkx/codegen` reads the configured GIR libraries and their transitive dependencies. It emits two linked package stores, `@gtkx/gi` and `@gtkx/jsx`, plus a project reference when enabled.

During execution, Node imports the generated ESM classes and methods. Their descriptors tell `@gtkx/runtime` and the native bridge how to resolve and call functions in the installed shared libraries through libffi. Native type lookup and GObject property access happen at runtime. GIR analysis belongs to code generation; `@gtkx/runtime` receives call descriptors from its consumers and does not load libgirepository.

The project's library selection and GIR versions define the generated API. Changing a GIR search path changes generated declarations; it does not install a native library that implements those declarations. In a project that uses Glitter, the GIR files and the GTK and libadwaita that the app loads both come from one release of [Glitter](https://github.com/gtkx-org/glitter), as [Glitter](/contributing/native-runtime#glitter) describes. See [Configuration and Codegen](/guide/configuration-and-codegen) for the application-facing configuration.

The entry points for this boundary are the [codegen runner](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/runner.ts), the [runtime callable adapter](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/fn.ts), and the [native binding API](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/api/bind.rs).

## A render and an interaction

Consider a component that renders a button and updates a label when the button is clicked. Its path through GTKX is:

1. The generated JSX component turns its props into a React host element identified by its GType name. Element-valued props become named child slots.
2. React reconciles the tree and asks GTKX's host configuration to create or update an instance.
3. The renderer uses generated metadata and registered element behaviors to construct the native object, apply values, and place children through the appropriate container API.
4. Generated GI methods describe the native calls. Runtime converts their arguments, and the Rust addon prepares native storage and invokes the underlying C functions.
5. GTK delivers the button's signal through the GLib main context. The runtime calls the connected JavaScript handler, and the renderer gives that handler React's discrete event priority.
6. The handler changes React state. React reconciles again, and the renderer updates the existing native label where the element's identity permits reuse.

React's component tree and the native object tree have different structures. The [renderer page](/contributing/react-renderer) explains those differences.

## One owning event-loop thread

The native addon acquires GLib's default [main context](https://docs.gtk.org/glib/main-loop.html) on the Node thread that initializes it. It integrates that context with [libuv](https://docs.libuv.org/en/v1.x/) using prepare, timer, and file-descriptor polling handles; on Bun and Deno, which have no libuv to integrate with, a helper thread waits for GLib and wakes the owning thread through Node-API. Node remains the outer event loop, allowing Node I/O, timers, promises, React scheduling, and GLib sources to make progress in the same application process.

The generated GIO application override invokes GLib's local command-line handling to register and activate an application without entering a blocking `g_application_run()` loop. The application keeps the Node loop alive while active, and its teardown releases that hold. React's application component waits for activation before rendering its children.

The owning-thread requirement extends to native wrappers and widget operations. Use worker threads for computation with plain data, which can be sent back to the owning thread. Details and source links are in [Native Runtime](/contributing/native-runtime).

The CLI supervises its application runner, forwards shutdown signals, and forces termination if shutdown times out. The runner exits when its IPC connection to the CLI closes. [Native UI integration](/contributing/testing#native-ui-integration) covers how headless sessions are released and reclaimed.

## State and ownership

Component, wrapper, and native allocation lifetimes have separate owners:

| Lifetime                    | Owner                                                                                | GTKX's role                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Component lifetime          | React's tree, keys, and effects.                                                     | Mount, update, and unmount host instances; release renderer handlers and behaviors.              |
| JavaScript wrapper lifetime | JavaScript reachability and native wrapper references.                               | Preserve wrapper identity for tracked native objects and associate wrappers with native handles. |
| Native allocation lifetime  | GObject reference counts or each native type's copy, reference, and free operations. | Honor ownership descriptors and release allocations through the correct mechanism.               |

Unmounting a component removes its placement and renderer-managed connections. Other JavaScript or native references can keep the object alive. When investigating a memory bug, check both the React lifetime and the native ownership contract.

A controlled prop and a native widget property represent the same application state. Writing a prop can itself emit a native signal. The renderer tracks its own mutations and suppresses configured user-event signals caused by those writes so they do not become feedback loops. User input continues through the connected handler.

## Tools

GTKX is built from these languages and runtimes:

| Technology                      | Role in GTKX                                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript 7                    | Native compiler for workspace builds, typechecking, and CLI consumer checks. TypeScript 6 supplies the compiler API to code generation, Vue tooling, and tests. |
| Oxc transformer                 | Emits generated GI and JSX store JavaScript and declarations; codegen falls back to TypeScript 6 without it.                                                    |
| React 19                        | Supplies components, hooks, state, context, and scheduling. `react-reconciler` connects React commits to GTKX's native element tree.                            |
| Node.js 26.7 or later           | Runs application JavaScript, loads the native addon, and provides the Node APIs used by applications and tooling.                                               |
| Rust, edition 2024              | Implements the native bridge, native value conversion, object lifetime handling, callbacks, and integration with the GLib main context.                         |
| C ABI and GObject Introspection | Describe the native functions, types, properties, signals, and ownership information that code generation translates into JavaScript and TypeScript.            |

Workspace `tsc` commands use the native TypeScript 7 compiler through the `@typescript/native` dependency alias. The `typescript` catalog entry aliases the TypeScript 6 compatibility package so code generation, Vue tooling, and batched semantic tests keep the stable compiler API. `pnpm exec tsc --version` reports the native compiler and `pnpm exec tsc6 --version` the compatibility compiler. Application templates and the tutorial declare their own TypeScript dependency.

pnpm manages the workspace and its shared dependency catalog. Nx discovers TypeScript, Oxlint, scoped ESLint, and Vitest targets, combines them with explicit package targets, orders their dependencies, and caches eligible results. [Testing](/contributing/testing#ci-verification-and-failure-reproduction) describes the targets CI runs.

The CLI uses Vite for application development and bundling. Its plugin stack integrates generated bindings, native assets, styles, settings, localization, and the application runtime. SWC transforms TypeScript and JSX for Fast Refresh during development; the React Compiler runs through Babel, and React Fast Refresh updates components in a running development session.

Vitest runs the JavaScript test suites. GTKX's plugin gives workers real headless Wayland displays, while the testing package works with native widgets and accessibility information. Upstream native fixtures are built with Meson and Ninja; local C fixtures use GCC. The native `test-asan` target uses AddressSanitizer and LeakSanitizer.

Oxlint runs JavaScript, typed TypeScript, React, Vitest, and cognitive complexity rules from `.oxlintrc.json`. The compiler and linter are pinned separately because Oxlint ships its own native type checker. `eslint.config.ts` covers what Oxlint does not: Vue files, the typed Vitest `unbound-method` rule, naming, statement padding, the rules in `scripts/eslint` that order modules and limit comments, and React Hooks rules scoped to files that Oxlint misclassifies.

Oxfmt checks handwritten source and configuration formatting. Codescythe checks unused files and exports, and Rust uses rustfmt and Clippy. Shared target defaults are declared in [nx.json](https://github.com/gtkx-org/gtkx/blob/main/nx.json), project targets and overrides in `project.json`, and package scripts in `package.json`.

## Finding the responsible layer

| Observable problem                                                           | Start reading                                                                                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| A generated method has an incorrect type, argument order, or return type.    | `packages/codegen/src/gir`, `analysis`, and `store/gi`.                                                                               |
| A correctly described call produces an invalid value or loses native memory. | `packages/runtime/src/fn.ts`, then `packages/native/src/ffi/codec` and `packages/native/src/handle.rs`.                               |
| A JSX prop is missing or has the wrong type.                                 | `packages/codegen/src/store/jsx` and `packages/config/src/builtin-elements.ts`.                                                       |
| A prop type is correct but the widget receives the wrong update.             | `packages/react/src/reconciler/apply-props.ts` and the registered element behaviors.                                                  |
| A child appears in the wrong place, disappears, or fails to reorder.         | `packages/react/src/reconciler/child-routing.ts` and `placement.ts`.                                                                  |
| Signals, timers, or shutdown stop making progress.                           | `packages/codegen/overrides/gio/overrides/application.ts`, `packages/runtime/src/lifecycle.ts`, and `packages/native/src/runloop.rs`. |

A renderer symptom can begin in generated metadata; a native ownership failure can begin in an incorrect GIR annotation. Follow the failing operation across the relevant boundaries.
