---
__default__: minor
---

`@gtkx/storybook` runs on Storybook 11. Storybook 11 no longer passes `argTypes` in the story context, and reading `context.argTypes` in a render function or decorator throws, so `StoryContext` no longer has an `argTypes` field. Read argument values from `args` instead. The other changes to story files are in the [Storybook 11 migration guide](https://github.com/storybookjs/storybook/blob/v11.0.0/MIGRATION.md#from-version-10x-to-1100).
