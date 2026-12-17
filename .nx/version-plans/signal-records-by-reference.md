---
__default__: patch
---

`emit` now passes a record to a signal parameter declared as passed by reference, such as the iterators of `GtkTextView::extend-selection`, without copying it, so handlers see and change the caller's record, and a handler can pass on a record it received.
