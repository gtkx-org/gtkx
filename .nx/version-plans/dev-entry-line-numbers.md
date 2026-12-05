---
__default__: patch
---

In `gtkx dev`, the entry module keeps its line numbers, so errors thrown there and the React Compiler's skip reports name the line you wrote. GTKX's bootstrap imports no longer push the entry's code down by a line or two.
