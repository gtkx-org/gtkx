---
__default__: minor
---

A story composed with `composeStories` or `composeStory` has `run()`, which runs its `beforeEach`, renders it with `@gtkx/testing` and calls its `play` function in a test. The cleanup runs after the test.
