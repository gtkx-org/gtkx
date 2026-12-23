---
__default__: patch
---

`gtkx dev` applies the save that repairs a broken stylesheet, and names the file and line of CSS that GTK rejects. Importing a `.scss`, `.pcss` or `.module.css` file now fails, and a stylesheet imported with `?raw` or `?inline` is no longer empty in Vitest.
