---
title: "Getting Started"
description: "Install the prerequisites, create a GTKX app, and run the development loop."
---

# Getting Started

Create a Linux desktop app with React and TypeScript, then edit it while its window stays open.

## What you need

GTKX requires Linux on x64 or arm64, with glibc 2.28 or later, and Node.js 26.7 or later. Type-checking a TypeScript app needs TypeScript 6 or later.

Install [Node.js](https://nodejs.org/en/download) with your preferred version manager, then check the version in the terminal you will use for development:

```bash
node --version
```

If the command stops with `cannot open shared object file`, see [A shared library is missing](/guide/troubleshooting#a-shared-library-is-missing).

### System packages

<span id="native-libraries"></span>A new project runs on [Glitter](/guide/configuration-and-codegen#gtk-from-glitter), GTKX's own build of GTK and libadwaita, so the development packages of GTK and libadwaita are not needed. Install the tools that GTKX runs and the system libraries that Glitter loads:

::: code-group

```bash [Fedora]
sudo dnf install gtk4 glib2-devel
```

```bash [Debian and Ubuntu]
sudo apt install libgtk-4-1 libglib2.0-dev-bin xz-utils
```

```bash [Arch Linux]
sudo pacman -S --needed gtk4 glib2
```

:::

Your app still loads GTK from Glitter, not from the package installed here. On another distribution, install its GTK 4 package and the package that has `glib-compile-resources`.

Run the app from a graphical desktop session.

## Scaffolding a new app

::: code-group

```bash [pnpm]
pnpm create gtkx@latest
```

```bash [npm]
npm create gtkx@latest
```

```bash [yarn]
yarn create gtkx@latest
```

:::

The scaffolder asks for a project directory, a display name, an application ID such as `com.example.MyApp`, and a package manager, then whether to use TypeScript and include the Vitest setup. Keep TypeScript and Vitest for typed components and native widget tests.

The `yarn` command needs Yarn 2 or later. With Yarn 1, start the project with npm or pnpm and choose Yarn as the package manager.

Start the app:

```bash
cd my-app
npm run dev
```

The first run downloads Glitter, about 13 MB, and generates the bindings. The starter uses an Adwaita application window with a counter. Click the button to increase the count. Change its label in `src/app.tsx` and save; the open window should update.

<figure class="result">
    <img class="result-light" src="/figures/guide-getting-started-app-light.png" width="400" height="300" loading="lazy" alt="A window titled My App showing Welcome to GTKX!, Count: 0, and a blue Increment button." />
    <img class="result-dark" src="/figures/guide-getting-started-app-dark.png" width="400" height="300" loading="lazy" alt="A window titled My App showing Welcome to GTKX!, Count: 0, and a blue Increment button." />
    <figcaption>The starter window, captured from the <code>src/app.tsx</code> below with the display name My App.</figcaption>
</figure>

::: details The starter `src/app.tsx`

<<< @/figures/guide/getting-started-app.tsx [src/app.tsx]

:::

For noninteractive creation and existing directories, see [`gtkx create`](/guide/cli#gtkx-create).

<span id="troubleshooting"></span><span id="updating-gtkx"></span>If the first run fails, [Troubleshooting](/guide/troubleshooting) covers missing GIR files and libraries, display connections, release-age gates, and edits that restart the app.

## The dev loop

`npm run dev` runs `gtkx dev`, which opens the app and watches your source files. Fast Refresh applies most edits to the open window and keeps its state; some edits [restart the app](/guide/troubleshooting#the-app-restarts-instead-of-refreshing) instead.

| Command             | Result                                                           |
| ------------------- | ---------------------------------------------------------------- |
| `npm run dev`       | Run the app and watch source files                               |
| `npm run build`     | Bundle the app into `dist/`, whose files must stay together      |
| `npm start`         | Run that production bundle with Node.js                          |
| `npm run typecheck` | Check the types, which the other commands do not                 |
| `npm test`          | Run the tests; see [Testing](/guide/testing)                     |
| `npm run deploy`    | Build a distributable package; see [Deploying](/guide/deploying) |

## Project structure

```text
my-app/
├─ gtkx.config.ts
├─ package.json
├─ tsconfig.json
├─ vitest.config.ts
├─ data/
│  └─ icons/
├─ src/
│  ├─ index.tsx
│  ├─ app.tsx
│  └─ gtkx-env.d.ts
└─ tests/
   └─ app.test.tsx
```

`gtkx.config.ts` holds the application ID, the icon directory and packaging metadata; [Configuration and Codegen](/guide/configuration-and-codegen) covers its other options. It also turns on every [`future` flag](/guide/upgrading-to-3#turn-on-the-future-flags), so a new project already behaves as GTKX 3.0 will. `data/icons/` holds the app icon. The component is in `src/app.tsx`; `src/index.tsx`, the <span id="the-entry-point-src-index-tsx"></span>entry point, renders it. [Application Lifecycle](/guide/application-lifecycle) explains both files and when the app ends.

The scaffold also writes the package manager's settings, described in [Release-age gates](/guide/cli#release-age-gates), and [files for coding agents](/guide/mcp#what-agents-are-given).

## Adding GTKX to an existing package

To add an app to a package that you already have, install GTKX in it:

```bash
npm install @gtkx/react react
npm install -D @gtkx/cli @gtkx/config @types/react typescript
```

Set `"type": "module"` in `package.json`, and create `gtkx.config.ts` with the app's ID:

```ts [gtkx.config.ts]
import { defineConfig } from "@gtkx/config";

export default defineConfig({
    applicationId: "com.example.PriceList",
    future: { v3UseGlitter: true },
});
```

Turn on the other [`future` flags](/guide/upgrading-to-3#turn-on-the-future-flags) too, as a new project does. In `tsconfig.json`, set the module system and the JSX transform, and list `node_modules/.gtkx/env.d.ts`, where `gtkx dev`, `gtkx build` and `gtkx codegen` write the types of the project's own assets and translations:

```json [tsconfig.json]
{
    "compilerOptions": {
        "module": "NodeNext",
        "jsx": "react-jsx",
        "strict": true,
        "skipLibCheck": true,
        "noEmit": true
    },
    "files": ["node_modules/.gtkx/env.d.ts"],
    "include": ["src", "gtkx.config.ts"]
}
```

Create `src/gtkx-env.d.ts`, which types `import.meta.env` and the imports of stylesheets and [assets](/guide/assets):

```ts [src/gtkx-env.d.ts]
/// <reference types="@gtkx/cli/env" />
```

Write `src/index.tsx` and `src/app.tsx` as [Application Lifecycle](/guide/application-lifecycle#the-application-element) shows, then start the app:

```bash
npx gtkx dev
```

## Next

- [Tutorial](/tutorial/): build Notes, a Markdown notes app with file watching, search, tests, and packaging.
- [JSX Elements](/guide/jsx-elements): how elements map props, signals and child slots to the native API.
- [Examples](https://github.com/gtkx-org/gtkx/tree/v2.11.1/examples): complete apps, from Hello World to the GTK and Adwaita demos, run from the GTKX repository.
- [Discussions](https://github.com/gtkx-org/gtkx/discussions): ask questions and share what you build.
