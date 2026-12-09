---
__default__: minor
---

`@gtkx/storybook` runs on Storybook 11. Storybook 11 no longer passes `argTypes` in the story context, so `StoryContext` has no `argTypes` field: read argument values from `args`. The [Storybook 11 migration guide](https://github.com/storybookjs/storybook/blob/v11.0.0/MIGRATION.md#from-version-10x-to-1100) lists the other changes to story files.
