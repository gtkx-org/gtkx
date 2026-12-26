---
title: "Workspaces"
description: "Run GTKX apps in pnpm, npm and Yarn workspaces, and build, test and publish component libraries."
---

# Workspaces

A workspace holds several GTKX apps and the packages of components they share. Each app's own settings are described in [Configuration and Codegen](/guide/configuration-and-codegen).

## Monorepos

GTKX apps and shared packages of components work in pnpm and npm workspaces with the package manager's default `node_modules` layout, and in Yarn workspaces whose root `.yarnrc.yml` sets `nodeLinker: node-modules`.

### Add an app

Inside a workspace whose root lists the target directory, in the `packages` of `pnpm-workspace.yaml` for pnpm or the `workspaces` of the root `package.json` for npm and Yarn, the scaffold adds the app to that workspace:

```bash
pnpm create gtkx@latest apps/my-app
```

The app installs through the workspace and gets no lockfile or package manager configuration of its own, so `pnpm add`, `gtkx upgrade` and other commands run from the app act on the whole workspace.

The package manager reads some settings that the app needs only from the workspace root. The scaffold does not write these settings; when the root lacks one, the command prints it, and you add it and run the workspace's install command.

The app gets its own `.mcp.json`, and the scaffold also adds a server named `gtkx` to the `.mcp.json` at the workspace root, where AI clients are usually opened. That server starts the app's [MCP server](/guide/mcp) through the workspace's package manager:

| Workspace       | Command                                             |
| --------------- | --------------------------------------------------- |
| pnpm            | `pnpm --dir apps/my-app exec gtkx mcp`              |
| npm             | `npm exec --no --workspace apps/my-app -- gtkx mcp` |
| Yarn 2 or newer | `yarn workspace my-app exec gtkx mcp`               |
| Yarn 1          | `yarn --silent --cwd apps/my-app gtkx mcp`          |

When the root already has a GTKX server, such as an earlier app's, the scaffold adds none, because [one server drives every running GTKX app](/guide/mcp#several-apps).

### Shared bindings

The apps of a workspace usually share one set of bindings, in the root `node_modules`, generated for the union of their `libraries`. They must agree on everything else that shapes the bindings: the versions of GTKX and React, `girPath`, `glitter.version`, `elements` and the [`future` flags that change the bindings](/guide/upgrading-to-3#turn-on-the-future-flags). Keep these aligned across the workspace, for example with a [pnpm catalog](https://pnpm.io/catalogs).

<span id="namespaces-per-app"></span>Each app still imports only the libraries it declares and their dependencies, which are also what `gtkx deploy` requires of the installed system.

### Shared packages

A shared package should declare `@gtkx/react` as a peer dependency, and it imports `@gtkx/gi` and `@gtkx/jsx` subpaths like an app. List it in the dependencies of each app that uses it, so `gtkx dev` loads it through Vite. The app declares the libraries that the package imports.

Export the package's source, so that apps run without building it first and `gtkx dev` refreshes the window when you save one of its components:

```json [packages/ui/package.json]
{
    "name": "@example/ui",
    "version": "0.1.0",
    "private": true,
    "type": "module",
    "exports": "./src/index.ts",
    "peerDependencies": {
        "@gtkx/react": "^2.0.0",
        "react": "^19.0.0"
    }
}
```

When `exports` names the built files instead, as in a [component library](#component-libraries), the apps load what the package's last `gtkx build` wrote. To publish a package that your apps use from source, repeat the library's `exports` under `publishConfig`: pnpm and Yarn write them into the published `package.json`, but npm does not.

An app's [Storybook](/guide/storybook) can show the stories of a shared package. Add a pattern that reaches them to the app's Storybook configuration:

```ts [apps/my-app/.storybook/main.ts]
import { defineConfig } from "@gtkx/storybook/config";

export default defineConfig({
    stories: ["src/**/*.stories.tsx", "../../packages/ui/src/**/*.stories.tsx"],
});
```

The explorer runs with the app's `gtkx.config.ts`, so the app also declares the libraries that the stories import. To browse the stories on their own, set the package up as a [component library](#component-libraries).

### Workspace sources

GTKX treats the sources of the workspace packages an app uses as part of the app. These are the packages that depend on `@gtkx/react` or `@gtkx/i18n` and that the app's dependencies, directly or through other such packages, link from outside `node_modules`: workspace packages and `link:` or `file:` directories. Codegen, `gtkx dev`, `gtkx build` and `gtkx deploy` read their `src` directories as they read the app's:

- Their [messages](/guide/internationalization) go into the app's gettext template and translation types, so the app's catalogs translate them.
- Their `?icon` and `?resource` [imports](/guide/assets) and their [GSettings schemas](/guide/settings#your-app-s-schema) are typed, bundled and installed with the app's own.
- Saving one of their files in `gtkx dev` updates the app's template and declarations.

Packages installed from a registry stay outside: their messages are not extracted, so a published [component library](#component-libraries) translates its text with [its own catalogs](/guide/advanced-internationalization#translate-a-component-library).

## Component libraries

A component library is a package of GTKX components that apps install, from their workspace or from a registry. It is not an application, so it has no `applicationId`. It needs a `gtkx.config.ts` only to list the GIR libraries its components import beyond Adwaita and GTK:

```ts [gtkx.config.ts]
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    libraries: ["GtkSource-5"],
});
```

`gtkx codegen`, `gtkx build`, `gtkx storybook` and the Vitest plugin work in such a package, with or without the file.

List `@gtkx/react` and `react` as peer dependencies in the library's `package.json`, with any other GTKX package its components import at runtime, such as `@gtkx/css` or `@gtkx/cairo`, so that it uses the app's copies. Do not make it depend on `@gtkx/gi` or `@gtkx/jsx`: each app generates those for the libraries it declares, so an app that uses the package must list in `libraries` every GIR library the package imports beyond Adwaita and GTK. A library that builds on another library with [registered classes](/guide/subclassing) lists that library as a peer dependency too.

For building and testing, add the peer packages, `@gtkx/cairo`, `@gtkx/cli`, `@gtkx/config`, `@gtkx/runtime`, `@gtkx/testing`, `@types/node`, `@types/react`, `typescript` and `vitest` as development dependencies. The package exports its built files:

```json [package.json]
{
    "name": "@example/ui",
    "version": "0.1.0",
    "type": "module",
    "exports": {
        ".": {
            "types": "./dist/index.d.ts",
            "default": "./dist/index.js"
        }
    },
    "files": ["dist"],
    "scripts": {
        "build": "gtkx build",
        "typecheck": "gtkx codegen && tsc",
        "test": "vitest run"
    }
}
```

Start from a scaffolded app's `tsconfig.json`, which resolves `@gtkx/gi` and `@gtkx/jsx` to the generated bindings, and copy its `src/gtkx-env.d.ts`, which types `import.meta.env` and asset imports such as `?icon`.

[`gtkx build`](/guide/cli#gtkx-build) builds the library into `dist`. The library's own `tsc` compiles each module under `src`, except tests and stories, into a JavaScript file and a declaration file. The build copies the stylesheets, images and other files that those modules import beside them, so keep the files under `src` and import each one. Import your own modules by relative paths, since the built files keep a [module alias](/guide/configuration-and-codegen#module-aliases) that points at `src`.

Publish the package with your package manager after building it, for example with `npm publish`. An app that installs the package needs no extra configuration. The styles that the library adds rank below the app's, so an app can restyle the library's widgets whatever the order and specificity of the rules.

To try a library checkout in an app, install the packed library, such as the file `npm pack` writes, or make both packages of one [monorepo](#monorepos).

A library whose registered classes take props through element behaviors exports those behaviors for each app to include. [Behaviors from a component library](/guide/advanced-elements#behaviors-from-a-component-library) shows both sides.

Test the components [as in an app](/guide/testing#setup), and add `@gtkx/storybook` to [browse them with `gtkx storybook`](/guide/storybook#start-the-explorer).
