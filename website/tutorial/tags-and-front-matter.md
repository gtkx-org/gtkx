---
description: "Read tags from YAML front matter and filter the note list with a drop-down."
---

# Filter by Tag

Read tags from each note's YAML front matter and filter the list by tag.

## Parse front matter

Tags live in the note file itself, in a block of YAML between two `---` lines at the top, so the notes folder stays plain Markdown that any editor can open. Install [micromark-extension-frontmatter](https://github.com/micromark/micromark-extension-frontmatter) and [mdast-util-frontmatter](https://github.com/syntax-tree/mdast-util-frontmatter), which teach the Markdown parser the block, [yaml](https://eemeli.org/yaml/) to read the YAML, and [zod](https://zod.dev/) to check what it holds. All four ship their own types:

```sh
npm install micromark-extension-frontmatter mdast-util-frontmatter yaml zod
```

`src/notes/note.ts` reads the tags from the tree:

<<< @/figures/tutorial/tags-and-front-matter/src/notes/note.ts{3,5,7-8,15-16,20-55,69-81} [src/notes/note.ts]

- `frontmatter` makes the parser recognize the block only at the very start of the file: a `---` line, the YAML, and a closing `---` line. `frontmatterFromMarkdown` turns it into a `yaml` node, the first child of the root, which holds the YAML as text. A file without the block has no such node and no tags.
- [`parseDocument`](https://eemeli.org/yaml/#parsing-documents) reads the YAML and collects syntax errors in `errors` instead of throwing.
- `FrontMatter` is a zod schema for what the block may hold. `tags` accepts a list (`tags: [home, reading]`) or a single tag (`tags: home`), and the `transform` trims each tag, drops a leading `#`, so `home` and `#home` are the same tag, and removes duplicates and empty ones. A `#` after a space starts a YAML comment, so a tag written with one must be quoted: `tags: "#home"`. `default` gives a block without `tags` an empty list, and zod ignores other keys.
- `safeParse` returns a failure instead of throwing. A value that isn't a name or a list of names, such as `tags: 2026`, which YAML reads as a number, fails with the message given to `union`, and the messages of all the failures are joined.
- A YAML or schema problem leaves the note without tags and puts the message in `tagsError`. The note still loads and shows in the list, and the preview shows the message.
- The excerpt, the tags and the preview all read the one tree, while the editor, the saves and the search keep using the whole `text`.

## Filter the list

`src/components/notes-screen.tsx` adds a drop-down of tags under the search entry:

<<< @/figures/tutorial/tags-and-front-matter/src/components/notes-screen.tsx{1,23-53,104,119-120,122,131-133,138-154} [src/components/notes-screen.tsx]

- `allTags` collects the tags of every note once, sorted alphabetically.
- `TagFilter` renders a [`DropDown`](/guide/components#dropdown) from `@gtkx/components`. Its items are "All Notes" followed by each tag. The values are strings, so the drop-down shows them as labels without a `renderItem`. Selection works by item ID, and "All Notes" takes the empty string, which no tag can be because `FrontMatter` drops empty ones. The tooltip says what the drop-down is for, since it shows only the current choice.
- `selectedTag` is what the user chose, and `tag` is what the list uses. When the chosen tag no longer exists, for example after you edit it out of the last note that had it, `tag` falls back to all notes, and passing it as `selectedId` moves the drop-down back to "All Notes".
- The tag and the search apply together: a note shows when it has the tag and matches the query. The search indexes each note's whole text, front matter included, so searching for a tag name also finds its notes.
- The drop-down renders only when some note has a tag, so a folder without front matter looks as before. The search entry and the drop-down share a box, which takes over the entry's margins.

## Show tags in the preview

Until now the preview rendered the whole file, so a front matter block showed as a horizontal rule above a heading made of the YAML. Now the block is a `yaml` node, and `Block` renders nothing for a node it has no case for. The editor still gets `note.text`, so the front matter stays editable.

`MarkdownPreview`, in `src/preview/markdown-preview.tsx`, shows the tags above the note, or the reason they couldn't be read:

<<< @/figures/tutorial/tags-and-front-matter/src/preview/markdown-preview.tsx{159-169,195-205} [src/preview/markdown-preview.tsx]

`Tags` renders a row of labels with libadwaita's `caption-heading` and `accent` [style classes](https://gnome.pages.gitlab.gnome.org/libadwaita/doc/1-latest/style-classes.html). A note without tags renders no row, and `tagsError` shows in a label with the `warning` style class.

## Run it

Add front matter to a few notes. Give `Book club.md` a list:

```md
---
tags: [home, reading]
---
# Book club

Next up: *Piranesi* by Susanna Clarke.
```

and put a block with a single tag at the top of `Recipes.md`:

```md
---
tags: home
---
```

The drop-down appears under the search entry. Choose **#home**, and the list narrows to Book club and Recipes. Open Book club and switch to the preview: its tags show above the heading, and the front matter doesn't. Change Recipes' block to `tags: 2026`, and its preview says that tags must be a name or a list of names, while the note stays in the list.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-tags-and-front-matter-light.png" width="720" height="480" loading="lazy" alt="The Notes window with #home chosen in the tag drop-down, the sidebar listing Book club and Recipes, and Book club's preview showing #home and #reading above its heading." />
    <img class="result-dark" src="/figures/tutorial-tags-and-front-matter-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with #home chosen in the tag drop-down, the sidebar listing Book club and Recipes, and Book club's preview showing #home and #reading above its heading." />
    <figcaption>Captured from <a href="#filter-the-list"><code>src/components/notes-screen.tsx</code></a> and <a href="#show-tags-in-the-preview"><code>src/preview/markdown-preview.tsx</code></a> above, with #home chosen and Book club open in the preview.</figcaption>
</figure>
