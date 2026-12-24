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

The app installs through the workspace and gets no lockfile or package manager configuration of its own, so `pnpm add`, `gtkx upgrade` and other commands run from the app act on the whole workspace. Its dependencies get their own version ranges rather than `catalog:` references, so a workspace catalog that pins another major version of `react` or `vitest` neither changes nor applies to the app.

The package managers read these settings only from the workspace root. The scaffold does not edit the root; when the root lacks an entry, the command prints it, and you add it and run the workspace's install command:

| Package manager | Root settings the app needs                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pnpm            | `allowBuilds` for `@swc/core` and `esbuild`, and the `minimumReleaseAgeExclude` exemptions, in `pnpm-workspace.yaml`                                                                  |
| npm             | `allowScripts` for `@swc/core` and `esbuild` in `package.json`, and the `min-release-age-exclude[]` lines in `.npmrc`                                                                 |
| Yarn            | `nodeLinker: node-modules` and, with Yarn 4.10 or newer, the `npmPreapprovedPackages` exemptions in `.yarnrc.yml`; `dependenciesMeta` for `@swc/core` and `esbuild` in `package.json` |

Until the root has them, pnpm skips the build scripts of `@swc/core` and `esbuild`, Yarn installs the workspace with Plug'n'Play, which GTKX does not support, and a release-age gate holds back a GTKX release published that day. When the install fails, the command prints the missing entries first; [Troubleshooting](/guide/troubleshooting#dependency-installation-fails-while-scaffolding) covers recovery.

The app gets its own `.mcp.json`, and the scaffold also adds a server named `gtkx` to the `.mcp.json` at the workspace root; [Other clients](/guide/mcp#other-clients) lists the command it runs.

### Shared bindings

Codegen writes the bindings into the `node_modules` directory the GTKX packages are installed in. In a workspace this is usually the root: pnpm keeps every package under the root `node_modules/.pnpm`, and npm and Yarn hoist them there.

Apps that resolve the same directory share one set of bindings, generated for the union of their `libraries`. Each app opens only its own [`libraries`](/reference/@gtkx/config/index/type-aliases/Config#libraries), in the order it lists them. An app whose configuration file is gone no longer counts. Codegen stops with an error naming the other app when apps sharing bindings differ in anything else:

- `girPath`, `glitter.version` or `elements`
- a [`future` flag that changes the bindings](/guide/upgrading-to-3#turn-on-the-future-flags)
- whether they use `@gtkx/react`
- a version of a GIR namespace, such as `Soup-2.4` and `Soup-3.0`
- the copies of `@gtkx/runtime`, `@gtkx/cairo`, `@gtkx/react`, `react` or `@types/react` they resolve

Keep these aligned across the workspace, for example with a [pnpm catalog](https://pnpm.io/catalogs). After changing `girPath`, `glitter.version`, `elements` or one of these flags in every app, run [`gtkx codegen --force`](/guide/cli#gtkx-codegen) in one of them; the others share its bindings again the next time they generate theirs.

### Namespaces per app

Each app still imports only the libraries it declares and their dependencies, which are also what `gtkx deploy` requires of the installed system. An app at the workspace root, where the bindings are written, sees every namespace. Apps that reach one `node_modules`, such as through a symlink, import the libraries of them all.

Importing a namespace that only another app declared fails:

- in `gtkx dev`, `gtkx build` and Vitest, with an error naming the library to add to `libraries`
- in Node, which reports the subpath as not exported
- in `tsc`, which reports the namespace as having no exports

### Shared packages

A shared package should declare `@gtkx/react` as a peer dependency, and it imports `@gtkx/gi` and `@gtkx/jsx` subpaths like an app. List it in the dependencies of each app that uses it, so `gtkx dev` loads it through Vite. A shared package resolves the bindings from the workspace root, so it can import any library some app declares; each app that uses it has to declare the libraries the package imports, or `gtkx dev`, `gtkx build` and Vitest stop with an error naming the library.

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

An app's [Storybook](/guide/storybook#stories-from-a-shared-package) configuration can list a shared package's stories with a pattern such as `../../packages/ui/src/**/*.stories.tsx`. A shared package can also run its own tests and Storybook explorer without an `applicationId`, as a [component library](#component-libraries) does.

### Workspace sources

GTKX treats the sources of the workspace packages an app uses as part of the app. These are the packages that depend on `@gtkx/react` or `@gtkx/i18n` and that the app's dependencies, directly or through other such packages, link from outside `node_modules`: workspace packages and `link:` or `file:` directories. Codegen, `gtkx dev`, `gtkx build` and `gtkx deploy` read their `src` directories as they read the app's:

- Their [messages](/guide/internationalization) go into the app's gettext template, `po/POTFILES.in` and translation types, at locations relative to the app such as `../../packages/ui/src/rating.tsx:18`, so the app's catalogs translate them. Their stories stay out of the catalogs, and so do the messages of a package's [own translation domain](/guide/internationalization#translate-a-component-library).
- Their `?icon=<name>` and `?resource=<path>` [imports](/guide/assets) are declared in the app's `node_modules/.gtkx/env.d.ts`, and their GSettings schemas get [types beside each schema](/guide/settings#your-app-s-schema), so the app's `tsc` accepts them. The app bundles and installs those schemas, and `gtkx deploy` requires a schema's file name to start with the app's ID, as for the app's own. The schema files the app loads under one name must be identical.
- Saving one of their files in `gtkx dev` updates the app's template and declarations, as saving one of the app's does.

Packages installed from a registry stay outside: their messages are not extracted, so a published [component library](#component-libraries) translates its text with [its own catalogs](/guide/internationalization#translate-a-component-library).

## Component libraries

A component library is a package of GTKX components that apps install, from their workspace or from a registry. It is not an application, so it has no `applicationId`. It needs a `gtkx.config.ts` only to list the GIR libraries its components import beyond Adwaita and GTK:

```ts [gtkx.config.ts]
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    libraries: ["GtkSource-5"],
});
```

`gtkx codegen`, `gtkx build`, `gtkx storybook` and the Vitest plugin work in such a package, with or without the file, while `gtkx dev` and `gtkx deploy` stop because they need an `applicationId`.

List `@gtkx/react` and `react` as peer dependencies in the library's `package.json`, with any other GTKX package its components import at runtime, such as `@gtkx/css` or `@gtkx/cairo`, so that it uses the app's copies. Do not make it depend on `@gtkx/gi` or `@gtkx/jsx`: each app generates those for the libraries it declares, so an app that uses the package must list in `libraries` every GIR library the package imports beyond Adwaita and GTK. If you bundle the library, leave `@gtkx/gi` external: a copy of the bindings inside the library would load beside the app's, and GTKX stops with an error naming both. A `.css` file the library imports needs no `@gtkx/css` dependency. The styles the library adds, with a `.css` file, `css` or `injectGlobal`, [rank below the app's](/guide/css#restyle-a-component-library).

For building and testing, add the peer packages, `@gtkx/cairo`, `@gtkx/cli`, `@gtkx/config`, `@gtkx/runtime`, `@gtkx/testing`, `@types/node`, `@types/react`, `typescript` and `vitest` as development dependencies. The generated bindings import the package's own `@gtkx/runtime` and `@gtkx/cairo`, so where the package manager does not hoist them, as pnpm does not, `gtkx codegen` stops with "Cannot resolve @gtkx/runtime" without the first and the tests fail with "Cannot find package '@gtkx/cairo'" without the second.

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

[`gtkx build`](/guide/cli#gtkx-build) builds the library into `dist`: the library's own `tsc` compiles each module under `src`, except tests and stories, into a JavaScript file and a declaration file, and the build copies the stylesheets, images and other files those modules import beside them, with the declaration files their types refer to. Imports stay as written, so the app's build bundles the library's stylesheets, icons and resources as it bundles its own. Keep those files under `src`, and import each one: the build fails when a module loads a file that it does not copy, as with `new URL("./data.json", import.meta.url)`. Start from a scaffolded app's `tsconfig.json`, which resolves `@gtkx/gi` and `@gtkx/jsx` to the generated bindings, and copy its `src/gtkx-env.d.ts`, which types `import.meta.env` and asset imports such as `?icon`.

In an app, `gtkx dev`, `gtkx build` and the Vitest plugin load an installed package that depends on a GTKX package, such as `@gtkx/react` or `@gtkx/runtime`, through Vite, so the app needs no extra configuration, and the app's `gtkx build` bundles the package and lists it in `BUNDLED-NOTICES`. Publish the package with your package manager after building it, for example `npm publish`.

To try a library checkout in an app, install the packed library, such as the file `npm pack` writes, or make both packages of one [monorepo](#monorepos). A checkout with its own `node_modules` that the app links through `npm link`, a `link:` dependency or a relative import resolves its own copy of GTKX, and GTKX stops with an error naming both copies.

A library whose registered classes take props through element behaviors exports those behaviors for each app to include, and names the same module in `elements.behaviors` of its own `gtkx.config.ts` for its tests. [Behaviors from a component library](/guide/jsx-elements#behaviors-from-a-component-library) shows both sides.

A GType name belongs to one class in a process, so an app can load only one version of a library that registers classes, and `registerClass` throws on the second. A library that builds on such a library should list it as a peer dependency, so that the app installs a single copy.

Test the components with `@gtkx/testing` and the Vitest plugin, as in an app:

```ts [vitest.config.ts]
import gtkx from "@gtkx/cli/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
    plugins: [gtkx()],
});
```

To browse the components in the [Storybook explorer](/guide/storybook), also add `@gtkx/storybook` as a development dependency and run `gtkx storybook`; the explorer registers as `org.gtkx.Library.Storybook`. In a workspace the package shares the bindings of the apps around it, under the rules described in [Monorepos](#monorepos).
