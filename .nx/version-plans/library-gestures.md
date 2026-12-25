---
__default__: minor
---

On a headless display, `userEvent` and the MCP tools now reach the pointer handling that widgets add themselves, such as a `VteTerminal`'s menu, an entry's icon and an `AdwCarousel`'s wheel, and `userEvent.drag` and `gtkx_drag` select text and move a pane's handle.
