---
__default__: minor
---

The Storybook explorer runs a story's `beforeEach` and its cleanup, and returns to the open story once its file loads again. In stories, `applicationId` from `virtual:gtkx-config` is now the explorer's own ID, so data stored under it stays apart from the app's.
