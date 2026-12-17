---
__default__: patch
---

List, grid and column views keep their scroll position and focus when the focused row is replaced or removed or `selectionMode` changes, instead of jumping to the first row, no longer go blank after a re-sort on GTK 4.22, and move the focus with the arrow keys when given no selection props. Cells now unmount as soon as their row leaves the list.
