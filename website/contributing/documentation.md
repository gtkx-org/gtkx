---
title: "Maintaining Documentation"
description: "Edit and check the GTKX website, follow its house style, register pages, and update pictured and recorded samples."
---

# Maintaining Documentation

## Edit and preview

The VitePress site lives in `website/`. Run these commands from the repository root:

```bash
pnpm nx run @gtkx/website:dev
pnpm nx run @gtkx/website:build
```

Both targets build the packages and generate the API reference with [TypeDoc](https://typedoc.org/) before running VitePress. Build the site and inspect the rendered pages after editing prose, navigation, or theme components.

The API reference is generated from the JSDoc in each package's source, so edit the comment there and regenerate; edits to generated reference files are overwritten. It covers the helpers GTKX packages export. Widget elements and their props are documented in each app's generated [`.gtkx/reference`](/contributing/code-generation) instead.

The usage lines and the command and option tables of the [CLI](/guide/cli) page are generated from what `gtkx --help` and each command's `--help` print, so edit a description in its definition in `packages/cli/src` or `packages/create-gtkx/src`.

The [documentation principles](/contributing/principles#write-focused-consistent-documentation) cover style and scope.

## Structure and style

Keep the main navigation focused on the Guide, the Tutorial, a Reference menu (API Reference, Config, and CLI), and Examples. Project resources belong in the Project menu. Add a guide to the sidebar group that matches the reader's task, and keep the tutorial in chapter order.

GTKX examples must use this project's generated APIs; upstream GTK or Adwaita examples describe native concepts, not GTKX syntax.

Guide pages and tutorial chapters explain the architecture and show the common workflows. What a single symbol does, takes, returns, defaults to or accepts belongs in its JSDoc, which the reference renders, and a step that uses the symbol links there. A limit that causes a crash, data loss or a broken build stays reachable from the guide.

Write each page for the reader who arrives at it. The Advanced pages are those in the groups Advanced Interfaces and Advanced Platform, and Advanced Packaging. Every other page covers what most apps need, and a task that few apps have goes on an Advanced page. An edge case goes into the JSDoc of the symbol it concerns, or into [Troubleshooting](/guide/troubleshooting) when a reader would search for its symptom. When you fix a bug, update the JSDoc rather than add a sentence to the guide. Leave out what an error message already says.

Start a page with its purpose and prerequisites. Explain the GTKX-specific steps and link to reference details. Every page ends with a pager to the previous and next sidebar entries, so add a `## Next` section only when the reader's next step leaves the sidebar order, such as Getting Started pointing to the tutorial. Prefer complete, small examples over repeated API inventories. Package READMEs should identify the package, show installation or its intended entry point, and link to the matching guide and reference. Package descriptions and keywords should describe that package's role and relevant integrations.

Describe observable behavior and explain its limits. Avoid unsupported performance claims and words such as "easy" or "simple" that substitute for explaining a task.

List command or tool options in a table whose first header is `Option` or `Tool`, with the default or a short attribute next and the description last. On phones the site stacks each row of such a table into an entry.

Keep code sample lines within 80 columns. The formatter wraps pictured samples in `website/figures/` at 80 columns but leaves code inside Markdown alone, so wrap inline samples by hand.

Check commands, imports, exported names, defaults, and requirements against the version being documented. The working tree is authoritative for the development docs; use the pinned release for stable docs. Preserve historical release announcements and changelogs as records of those releases.

Before publishing documentation changes:

- Build the website to check page registration, Markdown, and page links. Check heading fragments too; a successful page-link check does not prove an anchor exists.
- Inspect desktop and mobile navigation, the version switcher, and search on the rendered site.
- Run changed examples with the documented dependencies. For tutorial edits, apply the chapter's changes to the preceding chapter, not only to the finished application.
- Keep old URLs and heading anchors usable when reorganizing content. Update package READMEs and metadata when a package's role changes.

## Add or move pages

Guide and tutorial pages live under their version's prefix: `website/guide` for the root version and `website/v1/guide` for `/v1`. Register them in `guideGroups` or `tutorialItems` in `website/.vitepress/versioning.ts`. The build rejects unlisted pages so versions cannot silently diverge. An archived version keeps the sidebar it shipped with: `guideGroupsByVersion` and `tutorialItemsByVersion` give it its own lists.

Contributor pages follow `main` independently of releases. Register them in a sidebar group in `website/.vitepress/contributing.ts`. They appear in every version's navigation, search, and `llms.txt` exports, and remain at `/contributing/` during promotion.

A page that is merged or removed should keep its path as a short pointer page with `search: false`, `prev: false` and `next: false`, listed in `guidePointerPaths`, `tutorialPointerPaths` or `contributingPointerPaths`, with a `<span id>` for each old heading anchor.

Check links in both rendered pages and generated reference output.

<span id="documentation-versions"></span><span id="promote-a-prerelease"></span>[Publishing Releases](/contributing/releases#documentation-versions) describes the version manifest and how to [promote the documentation](/contributing/releases#promote-documentation-for-a-major-release) for a major release.

## Pictured samples

A sample whose result is visual should show the window it renders. Keep the sample in a file under `website/figures/` (`guide/` or `tutorial/`), show it on the page with a [snippet import](https://vitepress.dev/guide/markdown#import-code-snippets) such as `<<< @/figures/guide/components-list-view.tsx`, and add it to the `figures` list in `website/figures/capture.test.tsx`. The page then shows the code that was captured.

Give the entry a third element, an options object, when the capture needs more than a render: `before` runs before rendering, for example to seed files the sample reads; `prepare` runs after rendering, for example to wait for content or to narrow the window to the pictured state; `after` cleans up. Give pictured samples the margins a real app would use, so content does not touch the window edge.

A tutorial chapter that spans several files should keep them under `website/figures/tutorial/<chapter>/`, laid out like the reader's project (`src/`, `data/`, `tests/`), so their relative imports match. Later chapters show `diff` blocks against these files, so after changing one, check that each later diff still applies at its stated lines. The packaging chapter's `package.json` is a link to `tutorial/package.json`, so editing either edits both. The other files match those of `tutorial/`, which stays on the published release: when a chapter needs an API or a flag of the next release, exempt the file in `website/figures/check-snapshots.ts` until `tutorial/` moves to that release.

Regenerate the images after changing a pictured sample:

```bash
pnpm nx run @gtkx/website:figures
```

The target renders each sample with `@gtkx/testing` in Adwaita's light and dark styles and writes `website/public/figures/<name>-light.png` and `<name>-dark.png` at scale 2. Commit the images: the site build reads them and needs no display. The capture points `HOME`, `XDG_DATA_HOME`, `XDG_CONFIG_HOME` and `XDG_CACHE_HOME` at a temporary directory (`website/figures/setup.ts`), so samples that save data never read or write your own, and gives windows GNOME's default close-only title bar. It pins the interface font to Adwaita Sans 10 and the monospace font to Adwaita Mono, so the text does not depend on your desktop's font settings, and needs [Adwaita Sans and Adwaita Mono](https://gitlab.gnome.org/GNOME/adwaita-fonts), GNOME's interface fonts since GNOME 48, installed system-wide: without them every image changes. The website `typecheck` target checks the sample files, and checks them a second time with every `future` flag on, as a new project compiles them. The capture runs with those bindings too.

Place the figure where the text says what the reader should see. Its two images follow the site theme, and the caption links the code:

```html
<figure class="result">
    <img class="result-light" src="/figures/<name>-light.png" width="360"
        height="260" alt="…" />
    <img class="result-dark" src="/figures/<name>-dark.png" width="360"
        height="260" alt="…" />
    <figcaption>
        Captured from <a href="#section">the sample</a> above.
    </figcaption>
</figure>
```

Set `width` and `height` to half the PNG's pixel size, and describe the window in `alt`. Keep `class`, `src` and `width` in this order on one line: the site finds them there to link each image wider than 400 to the PNG, so phone readers can open it at full size.

The landing page's hero and the tutorial introduction show the `landing-*` captures of the finished Notes app. A capture can also measure parts of its window: give its entry a `regions` function that returns the bounds of the widgets to mark. The target writes them to `website/.vitepress/theme/landing/hero-regions.json`, which the hero reads to place its hotspots over the image. Commit that file with the images so the two never drift apart.

## Recorded samples

A sample whose result is motion should show a short looping clip. Keep the sample under `website/figures/` as a pictured sample is, and add it to the `clips` list in `website/figures/record.test.tsx` with its window size and a `play` function. `play` sets the stage, then calls `take` around the part to record. `playSample` covers the common case: it renders a component in a window and turns one boolean prop on, then off.

The Fast Refresh clip records the real dev server. It copies the chapter as it stands before its edit to `website/figures/.clips/`, runs `gtkx dev` on `website/figures/clips/fast-refresh.tsx`, which opens the pictured note, and saves the chapter's changes while recording.

Regenerate the clips after changing a recorded sample:

```bash
pnpm nx run @gtkx/website:clips
```

The target records each clip on the test worker's headless display, in Adwaita's light and dark styles, with the same isolated directories and pinned font as the figures. Each clip is written to `website/public/clips/` as `<name>-light.webm` and `<name>-dark.webm`, with its last frame as a `.png` poster. Besides the fonts the figures need, install `grim` and an `ffmpeg` built with `libvpx-vp9`. Commit the files: the site build reads them and needs none of these tools.

A take fails when the machine captures fewer than 30 frames a second or the clip is larger than 400 KB. Shorten the clip before lowering its quality. Two recordings never have the same bytes, so commit new ones only when a recorded sample changed, and play them before committing.

Show a clip with the `WindowClip` component in place of the two images:

```html
<figure class="result">
    <WindowClip name="<name>" :width="360" :height="160" alt="…" />
    <figcaption>
        Recorded from <a href="#section">the sample</a> above.
    </figcaption>
</figure>
```

Set `width` and `height` to the window size given in `record.test.tsx`.

## Brand assets

The mark and the wordmark live in `website/public/`. Use these files instead of setting the name in text next to the mark.

| File                                                | Use                                                                                                                                                                   |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gtkx-mark.svg`                                     | The red tile: favicon, app icons, avatars. Never recolor it.                                                                                                          |
| `logo-wordmark-light.svg`, `logo-wordmark-dark.svg` | The mark followed by "GTKX" in Red Hat Display 800, as outlines, for light and dark backgrounds. The site's navigation and footer, the README, and `og.png` use them. |
| `gtkx-glyph.svg`                                    | The orbits without the tile, in `currentColor`, for single-color and small inline uses.                                                                               |
| `og.png`                                            | The social card of every page. Its source is `website/scripts/og.html`; after editing it, run `node website/scripts/og.mjs`, which renders it with a local Chromium.  |

- Leave clear space of at least one orbit width (11/128 of the tile, at least 4px) around the mark.
- Don't set the wordmark in another typeface, in the gradient, or in red.
- Don't place the red tile on a red or photographic background; use the glyph instead.
- Red text uses `--text-brand`, and the large headline accent uses `--gradient-text`, which has a light and a dark value (`website/.vitepress/theme/styles/tokens.css`). Keep `--brand` for the mark, the glow, focus rings, and other non-text accents.
