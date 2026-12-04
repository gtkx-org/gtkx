---
description: "Parse Markdown with an npm package and render the syntax tree as native GTK widgets."
---

# Render the Preview

Parse each note with `mdast-util-from-markdown` and render its syntax tree as GTK widgets, so the preview is native text that follows the system style, then restyle it while the app runs.

## Parse Markdown

Install the parser and the types of the tree it returns:

```bash
npm install mdast-util-from-markdown mdast-util-to-string unist-util-visit
npm install -D @types/mdast
```

`fromMarkdown` turns a note's text into an [mdast](https://github.com/syntax-tree/mdast) syntax tree: a root node whose children are blocks, such as headings, paragraphs and lists, which hold inline nodes, such as text, emphasis and links.

`src/notes/note.ts` now parses each note into a tree and takes the excerpt from it:

<<< @/figures/tutorial/the-markdown-preview/src/notes/note.ts{1-4,10,14-29} [src/notes/note.ts]

- `toNote` parses the text once and keeps the tree on the note as `tree`.
- `excerptOf` walks the tree depth first with `visit` from [unist-util-visit](https://github.com/syntax-tree/unist-util-visit) to the first paragraph, including one inside a list item or a block quote, and returning `EXIT` ends the walk there. Headings, which usually repeat the note's name, and code blocks aren't paragraphs.
- `toString` from [mdast-util-to-string](https://github.com/syntax-tree/mdast-util-to-string) joins the paragraph's text: emphasis and links give their children's text, inline code its code and an image its description.

## Map nodes to widgets

Inline formatting becomes [Pango markup](https://docs.gtk.org/Pango/pango_markup.html), the tags a `GtkLabel` renders when `useMarkup` is set. A new folder, `src/preview/`, holds the conversion in `markup.ts`:

<<< @/figures/tutorial/the-markdown-preview/src/preview/markup.ts [src/preview/markup.ts]

- [`GLib.markupEscapeText`](https://docs.gtk.org/glib/func.markup_escape_text.html) escapes the note's own text, so a `<` or `&` in a note shows as written instead of breaking the markup. Inline HTML shows as text too.
- A link becomes an `<a href>` tag, which the label underlines and makes clickable.
- `fromMarkdown` follows [CommonMark](https://spec.commonmark.org/), so GitHub's strikethrough, tables and task lists stay as text.

`src/preview/markdown-preview.tsx` renders the blocks:

<<< @/figures/tutorial/the-markdown-preview/src/preview/markdown-preview.tsx [src/preview/markdown-preview.tsx]

- `MarkdownPreview` takes the note and renders the children of its `tree`, which `toNote` has already parsed.
- `Block` picks a widget for each block node. Headings, paragraphs and HTML blocks are labels with markup, and a code block is a monospace label the user can select. A block quote and each list item render their own children, so lists and quotes nest. Other nodes, such as link definitions, render nothing.
- The labels take their look from libadwaita [style classes](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/style-classes.html): `title-1` to `title-4` and `heading` size the headings, `monospace` sets code in a fixed-width font, and `dimmed` lowers a quote's contrast.
- `AdwClamp` keeps lines a readable length in a wide window, and the scrolled window scrolls only vertically, since the labels wrap.
- `accessibleRole` tells screen readers what each widget is: the preview is a document named Preview, and headings are headings rather than plain labels.
- Every label reports an activated link through `onActivateLink`. Blocks nest to any depth, so `LinkContext` hands the handler down rather than passing it through every block's props; see React's [`createContext`](https://react.dev/reference/react/createContext).

## Switch between editor and preview

The note screen, `src/screens/note-screen.tsx`, puts the editor and the preview in a [`GtkStack`](https://docs.gtk.org/gtk4/class.Stack.html), which shows one child at a time:

<<< @/figures/tutorial/the-markdown-preview/src/screens/note-screen.tsx{1,4,8,10,12-16,23-31,43-57} [src/screens/note-screen.tsx]

- Each child sits in a [`GtkStackPage`](/guide/components#stack-pages), the object the stack keeps for it, and `visibleChildName` shows the page with that `name`. The crossfade animates the switch.
- Both pages stay mounted, so the editor keeps its cursor and undo history while the preview shows, and the preview follows every edit.

The toggle button that sets `preview` belongs in the note's header bar, which the navigator builds from the screen's `options`, so the state lives in `NoteNavigation`, in `src/app.tsx`:

<<< @/figures/tutorial/the-markdown-preview/src/app.tsx{8,11,24,86-93,95-97} [src/app.tsx]

- `headerEnd` puts the button at the end of the content pane's header bar; [Headers](/guide/navigation#headers) lists the other header options. `active` and `onNotifyActive` keep the button and the state in step, as in [The JSX prop model](/guide/jsx-elements#the-jsx-prop-model).
- The `Note` screen takes a function as its child instead of `component`, so it can pass `preview` along with the navigator's props; see React Navigation's [Passing additional data](https://reactnavigation.org/docs/hello-react-navigation#passing-additional-data).
- The state outlives each note, so the preview stays on when another note opens.

## Follow links

Website relaunch links to another note with `[kickoff](<Meeting notes.md>)`. A link like that should open the note in the app. `src/notes/files.ts` gains `linkedNoteName`, which turns a link into a note name:

<<< @/figures/tutorial/the-markdown-preview/src/notes/files.ts{21-31} [src/notes/files.ts]

`linkedNoteName` accepts a relative link, one without a scheme such as `https:` ([`GLib.Uri.peekScheme`](https://docs.gtk.org/glib/type_func.Uri.peek_scheme.html)), to a visible `.md` file in the notes folder, and decodes escapes such as `%20` with [`GLib.Uri.unescapeString`](https://docs.gtk.org/glib/type_func.Uri.unescape_string.html). Any other link gives `null`, including one into another folder or one that escapes a `/`.

`openLinkedNote` in the note screen above navigates to the linked note and returns `true`, which tells the label the link is handled. For any other link it returns `false`, and the label's default handler for [`activate-link`](https://docs.gtk.org/gtk4/signal.Label.activate-link.html) opens it in the app the system uses for it, such as the web browser. A link to a note the folder doesn't have shows Note Not Found.

## Restyle it while it runs

`npm run dev` applies each saved component to the open window with Fast Refresh. React state, such as the open note, and the widgets the edit didn't change, such as the editor with its cursor and undo history, stay as they were, and the refreshed components' effects run again. [The app restarts instead of refreshing](/guide/troubleshooting#the-app-restarts-instead-of-refreshing) lists the edits that restart the app instead.

Open a note with a quote and a code block. If your folder has none, save this as `Meeting notes.md` in it:

````md
# Meeting notes

Kickoff with design and docs, Tuesday 10:00.

> Launch when the content is ready, not before.

Preview the new site locally:

```sh
npm install
npm run docs:dev
```
````

The preview renders the quote as dimmed text and the code block as a plain monospace label. Change `CodeBlock` and `QuoteBlock` in `src/preview/markdown-preview.tsx`, saving after each:

<<< @/figures/tutorial/fast-refresh/src/preview/markdown-preview.tsx{74-88,92-101} [src/preview/markdown-preview.tsx]

- `CodeBlock` puts the label in a box with the [`card`](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/style-classes.html#boxed-lists-cards) style class, which gives it the rounded background of a boxed list. The margins keep the code clear of the card's edge, and `hexpand` stretches the label across the card.
- `QuoteBlock` sets a vertical [`GtkSeparator`](https://docs.gtk.org/gtk4/class.Separator.html) beside the quote's blocks, as a bar. The module already imports `GtkSeparator` for thematic breaks.

## Run it

Save the files. The new imports restart the app. The excerpts in the list now show text without Markdown syntax.

Open a note and press the eye button in its header bar: the note shows as headings, formatted paragraphs and lists. Activate a link to another note to open it.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-the-markdown-preview-light.png" width="720" height="480" loading="lazy" alt="The Notes window with Website relaunch shown as a rendered preview: a large title, a paragraph with bold text and a kickoff link, a Milestones heading and a numbered list." />
    <img class="result-dark" src="/figures/tutorial-the-markdown-preview-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with Website relaunch shown as a rendered preview: a large title, a paragraph with bold text and a kickoff link, a Milestones heading and a numbered list." />
    <figcaption>Captured from <a href="#switch-between-editor-and-preview"><code>src/app.tsx</code></a> above, after opening Website relaunch and turning on the preview.</figcaption>
</figure>

With Meeting notes open in the preview, save each change to `markdown-preview.tsx`: the code block moves into a card, the quote gets its bar, and the note stays open.

<figure class="result">
    <WindowClip name="tutorial-fast-refresh" :width="720" :height="480" alt="The Notes window showing Meeting notes as a rendered preview while two edits are saved: the code block moves into a card, then the quote gets a bar beside it." />
    <figcaption>Recorded under <code>npm run dev</code> while saving each change to <a href="#restyle-it-while-it-runs"><code>src/preview/markdown-preview.tsx</code></a> above.</figcaption>
</figure>
