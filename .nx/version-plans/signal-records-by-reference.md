---
__default__: patch
---

`emit` now passes a record to a signal parameter declared with `G_SIGNAL_TYPE_STATIC_SCOPE`, such as the iterators of `GtkTextView::extend-selection`, by reference, so handlers see and change the caller's record, and `userEvent` double clicks on a text view select what its handlers set.
