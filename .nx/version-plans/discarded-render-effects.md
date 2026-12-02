---
__default__: patch
---

An element from a render React discards, such as one beside a component that suspends, no longer leaves work behind. It no longer calls its handlers when an object it shares changes later, no longer reports the changes that placing its children caused, and no longer configures the pages its parent created for it. The next commit no longer restores its props, applies its accessibility props, sets its text or checks its slots. An element that React commits receives the property notifications from before its commit after that commit.
