---
description: "Write stories for the Markdown preview and explore its states in Storybook."
---

# Develop the Preview in Storybook

Render the Markdown preview on its own, with one story for each kind of Markdown, and change how it renders without opening a note in the app.

`@gtkx/storybook` shows the stories in a native explorer window; [Storybook](/guide/storybook) covers it in full.

## Set up Storybook

Install the explorer as a development dependency:

```sh
npm install -D @gtkx/storybook
```

Add a script that starts it to `package.json`:

```json{4} [package.json]
{
    "scripts": {
        "dev": "gtkx dev",
        "storybook": "gtkx storybook"
    }
}
```

`.storybook/main.ts` tells the explorer where the stories are, as patterns relative to the project root:

<<< @/figures/tutorial/storybook/.storybook/main.ts [.storybook/main.ts]

## Write stories

A stories file sits next to the component it renders and follows Storybook's [Component Story Format](https://storybook.js.org/docs/api/csf). Create `src/preview/markdown-preview.stories.tsx`:

<<< @/figures/tutorial/storybook/src/preview/markdown-preview.stories.tsx [src/preview/markdown-preview.stories.tsx]

- `title` groups the stories under Preview/Markdown in the explorer's sidebar.
- `args` gives every story empty Markdown and a link handler. Each story sets `text` to the Markdown it shows, and Tagged starts it with front matter.
- `render` turns `text` into a note with `toNote` and hands it to `MarkdownPreview`, so a story shows what the app shows for a file with that text, tags included.
- The explorer shows a [control](https://storybook.js.org/docs/essentials/controls) only for an argument whose `argTypes` entry declares one. Formatting declares a text control for `text`.
- `action: "activate-link"` lists each call to `onActivateLink` under Actions, with the link's target, and still calls the handler from `args`. That handler returns `true`, which tells the label the link is handled (see [Follow links](/tutorial/the-markdown-preview#follow-links)), so GTK doesn't try to open it.

## Run Storybook

```sh
npm run storybook
```

The explorer lists the stories in its sidebar. Selecting one shows the preview beside the story's Controls and Actions.

## Run it

Select Formatting and edit its text control: the preview renders each change as you type. Select Links and click a link: Actions lists `activate-link` with the link's target.

Keep the explorer open, change `src/preview/markdown-preview.tsx` and save it: the story updates in place, as the app does with [Fast Refresh](/tutorial/the-markdown-preview#restyle-it-while-it-runs).

<figure class="result">
    <img class="result-light" src="/figures/tutorial-storybook-light.png" width="880" height="540" loading="lazy" alt="The GTKX Storybook window with the Preview/Markdown stories in the sidebar and Formatting selected: the preview shows bold, italic and inline code, and the Controls panel shows the story's Markdown text." />
    <img class="result-dark" src="/figures/tutorial-storybook-dark.png" width="880" height="540" loading="lazy" alt="The GTKX Storybook window with the Preview/Markdown stories in the sidebar and Formatting selected: the preview shows bold, italic and inline code, and the Controls panel shows the story's Markdown text." />
    <figcaption>Captured from <a href="#write-stories"><code>src/preview/markdown-preview.stories.tsx</code></a> above, with the Formatting story selected.</figcaption>
</figure>
