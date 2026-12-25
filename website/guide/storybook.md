---
title: "Storybook"
description: "Browse native GTKX component stories, edit arguments, record actions, and reuse the same stories in integration tests."
---

# Storybook

`@gtkx/storybook` runs [CSF3 component stories](https://storybook.js.org/docs/api/csf) in a native Adwaita explorer. It supplies a story navigator, a preview, controls, and an action panel, using the same GTKX runtime and generated bindings as your application.

GTKX reuses Storybook 11's composition APIs. Browser addons, a browser manager, MDX, Autodocs, `play`, loaders, Storybook preview hooks, and static interactive publishing are unsupported. Configured globals are available in context; there is no global toolbar.

## Start the explorer

In an existing GTKX project:

```sh
npm install -D @gtkx/storybook
```

Start the explorer with `npx gtkx storybook`; add [`--headless --size 1280x900`](/guide/cli#gtkx-storybook) when you need a private display. It finds story files such as `src/button.stories.tsx` under `src` without configuration. To choose other files, create `.storybook/main.ts`:

```ts
import { defineConfig } from "@gtkx/storybook/config";

export default defineConfig({
    stories: ["src/components/**/*.stories.tsx"],
});
```

Your `gtkx.config.ts` still defines the application settings and additional GIR libraries.

Stories stay out of the [translation catalogs](/guide/internationalization): files matched by the `stories` patterns in `.storybook/main.ts`, or by `src/**/*.stories.*` without that file, are left out of `po/POTFILES.in` and the template, so translators never see story fixture text.

A running explorer exposes the [GTKX MCP server](/guide/mcp) for live widget inspection and interaction.

### Stories from a shared package

In a [monorepo](/guide/workspaces#monorepos), an app's patterns can reach the stories of a shared component package, as Storybook monorepo configurations do:

```ts
export default defineConfig({
    stories: ["src/**/*.stories.tsx", "../../packages/ui/src/**/*.stories.tsx"],
});
```

Every matched file must lie inside the workspace root, the directory holding `pnpm-workspace.yaml` or the `package.json` with `workspaces`. The explorer runs with the app's `gtkx.config.ts`, so the app has to declare the libraries the shared stories import.

To browse a shared package's stories on their own, set it up as a [component library](/guide/workspaces#component-libraries), add `@gtkx/storybook` as a development dependency and run `gtkx storybook` in its directory. It needs no `applicationId`; its explorer registers as `org.gtkx.Library.Storybook`.

### Data shared with the app

The explorer runs under the project's application ID with a `.Storybook` suffix, and stories read that ID as `applicationId` from [`virtual:gtkx-config`](/guide/configuration-and-codegen#modes-and-shared-configuration). It can therefore run alongside `gtkx dev`, and a data directory or bus name built from `applicationId` is not the app's.

Settings and folders with fixed names stay shared. A story that changes a setting or writes to such a folder changes the app's own data. To keep changed settings in memory, start the explorer with `--headless`.

## Define stories

Keep each component in its own module so that Fast Refresh updates it in place. Write a component in `src/button.tsx`:

<<< @/figures/guide/storybook/button.tsx [src/button.tsx]

and its stories in `src/button.stories.tsx`:

<<< @/figures/guide/storybook/button.stories.tsx [src/button.stories.tsx]

<figure class="result">
    <img class="result-light" src="/figures/guide-storybook-explorer-light.png" width="880" height="540" loading="lazy" alt="The GTKX Storybook window: a sidebar listing the Default and Disabled stories under Components/Button, a preview with a Save button, a Controls group with a label text row and an enabled switch, and an Actions group listing one clicked call." />
    <img class="result-dark" src="/figures/guide-storybook-explorer-dark.png" width="880" height="540" loading="lazy" alt="The GTKX Storybook window: a sidebar listing the Default and Disabled stories under Components/Button, a preview with a Save button, a Controls group with a label text row and an enabled switch, and an Actions group listing one clicked call." />
    <figcaption>The explorer showing these stories, captured after clicking <strong>Save</strong> in the preview. The controls come from <code>argTypes</code>, and the click is recorded under <strong>Actions</strong>.</figcaption>
</figure>

[`ArgTypes`](/reference/@gtkx/storybook/index/type-aliases/ArgTypes) describes which `argTypes` entries give an argument a row under **Controls**, and which keep the row without a control.

An `action` entry in `argTypes` records each call under **Actions** and still calls the handler the story passes in `args`. The component receives whatever that handler returns or throws, so a story can show the component's error state with a handler that rejects.

Shared preview configuration belongs in `.storybook/preview.tsx`, exported as an object satisfying `Preview` from `@gtkx/storybook`.

### Prepare the state a story reads

A component that reads a store needs the store in the right state before it renders. Set the state in [`beforeEach`](/reference/@gtkx/storybook/index/type-aliases/BeforeEach) and return a function that restores it:

```tsx
export const SignedIn = {
    beforeEach: () => {
        session.user = "Ada";

        return () => {
            session.user = "nobody";
        };
    },
} satisfies Story;
```

The metadata and the preview configuration accept `beforeEach` too, for the state that several stories need. Only the explorer runs it, so a [test that composes the story](#reuse-stories-in-native-tests) sets the state itself.

## Reuse stories in native tests

With the [GTKX Vitest setup](/guide/testing), import and compose the same module:

```tsx
import * as Gtk from "@gtkx/gi/gtk";
import { composeStories } from "@gtkx/storybook";
import { render, screen, userEvent } from "@gtkx/testing";
import { expect, it } from "vitest";
import * as stories from "./button.stories.js";

const { Default } = composeStories(stories);

it("invokes the button callback", async () => {
    let clicks = 0;
    await render(<Default onClicked={() => { clicks += 1; }} />);

    await userEvent.click(
        screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }),
    );

    expect(clicks).toBe(1);
});
```

Render a window story as any component that creates its own window, with `{ container: rootElement }` from `@gtkx/react`; a story whose window is an `AdwApplicationWindow` also needs an `<AdwApplication>` around it, as in the [Testing guide](/guide/testing#rendering-a-component).

## Window stories and the explorer window

<span id="lifecycle-and-compatibility"></span>Switching stories unmounts the previous preview, including its windows and dialogs.

Content stories render inside the explorer window and receive its application and parent-window contexts. A story owning a separate window should set `parameters: { gtkx: { preview: "window" } }`. An `<AdwApplication>` in a story runs beside the explorer's: without an `applicationId`, it gets an ID of its own that starts with the explorer's and changes each time the explorer starts.

A content story whose component has its own header bar shows the explorer's window controls in it, and its close button closes the explorer. Pass `showStartTitleButtons` and `showEndTitleButtons` through to the header bar and set them to `false` in the story's `args`, or render the whole window in a `preview: "window"` story.

Give a window story a component that does not call `quit()`, such as a window without the scaffold's `onCloseRequest={quit}`. `quit()` unmounts every root in the process and quits their applications, so it stops the explorer instead of closing the story.

The [example project](https://github.com/gtkx-org/gtkx/tree/v2.10.0/examples/storybook) demonstrates controls, dialog and window stories, and native integration tests.
