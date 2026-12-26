---
description: "Read tags from YAML front matter and filter the note list with a drop-down."
---

# Filter by Tag

Read tags from each note's YAML front matter and filter the list by tag.

## Parse front matter

Tags are kept in the note file itself, in a block of YAML between two `---` lines at the top, so the notes folder stays plain Markdown that any editor can open. Install [micromark-extension-frontmatter](https://github.com/micromark/micromark-extension-frontmatter) and [mdast-util-frontmatter](https://github.com/syntax-tree/mdast-util-frontmatter), which teach the Markdown parser the block, [yaml](https://eemeli.org/yaml/) to read the YAML, and [zod](https://zod.dev/) to check what it holds. All four ship their own types:

```sh
npm install micromark-extension-frontmatter mdast-util-frontmatter yaml zod
```

`src/notes/note.ts` reads the tags from the tree:

<<< @/figures/tutorial/tags-and-front-matter/src/notes/note.ts{3,5,7-8,15-16,20-59,73-85} [src/notes/note.ts]

- `frontmatter` makes the parser recognize the block only at the very start of the file, and `frontmatterFromMarkdown` turns it into a `yaml` node, the first child of the root. A file without the block has no tags.
- `FrontMatter` is a zod schema for what the block may hold: `tags` as a list (`tags: [home, reading]`) or a single tag (`tags: home`). A leading `#`, which YAML accepts only inside quotes, is dropped.
- A YAML or schema problem, such as `tags: 2026`, which YAML reads as a number, leaves the note without tags and puts the message in `tagsError`. The note still loads and shows in the list, and the preview shows the message.

## Filter the list

`src/screens/notes-screen.tsx` adds a drop-down of tags under the search entry:

<<< @/figures/tutorial/tags-and-front-matter/src/screens/notes-screen.tsx{1,24-54,117,139-140,142,151-153,158-174} [src/screens/notes-screen.tsx]

- `TagFilter` renders a [`DropDown`](/guide/components#dropdown) with "All Notes" followed by each tag.
- `selectedTag` is what the user chose, and `tag` is what the list uses. When the chosen tag no longer exists, for example after you edit it out of the last note that had it, `tag` falls back to all notes.
- The tag and the search apply together.

## Show tags in the preview

`Block` renders nothing for the `yaml` node. `MarkdownPreview`, in `src/preview/markdown-preview.tsx`, shows the tags above the note, or the reason they couldn't be read:

<<< @/figures/tutorial/tags-and-front-matter/src/preview/markdown-preview.tsx{159-169,195-205} [src/preview/markdown-preview.tsx]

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

The drop-down appears under the search entry. Choose **#home**, and the list narrows to Book club and Recipes. Open Book club and switch to the preview: its tags show above the heading, and the front matter doesn't. Change Recipes' block to `tags: 2026`, and the note leaves the list, because it no longer has the #home tag. Choose **All Notes** and open Recipes: its preview says that tags must be a name or a list of names.

<figure class="result">
    <img class="result-light" src="/figures/tutorial-tags-and-front-matter-light.png" width="720" height="480" loading="lazy" alt="The Notes window with #home chosen in the tag drop-down, the sidebar listing Book club and Recipes, and Book club's preview showing #home and #reading above its heading." />
    <img class="result-dark" src="/figures/tutorial-tags-and-front-matter-dark.png" width="720" height="480" loading="lazy" alt="The Notes window with #home chosen in the tag drop-down, the sidebar listing Book club and Recipes, and Book club's preview showing #home and #reading above its heading." />
    <figcaption>Captured from <a href="#filter-the-list"><code>src/screens/notes-screen.tsx</code></a> and <a href="#show-tags-in-the-preview"><code>src/preview/markdown-preview.tsx</code></a> above, with #home chosen and Book club open in the preview.</figcaption>
</figure>
