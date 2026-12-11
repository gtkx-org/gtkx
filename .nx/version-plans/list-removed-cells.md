---
__default__: patch
---

The cells of items a list removes now unmount in the commit that removes them, instead of when the garbage collector frees a row a test query touched, so filtering a list in a test no longer logs act warnings afterwards.
