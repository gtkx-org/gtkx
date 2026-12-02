---
__default__: patch
---

An element from a render React discards, such as one beside a component that suspends, no longer calls its handlers when an object it shares changes later, no longer reports the changes that placing its children caused, no longer configures the pages its parent created for it, and no longer has its text set or its slots checked by the next commit. An element that React commits receives the property notifications from before its commit after that commit; its other signals from before its commit are not reported. Removing a notebook now also disconnects the handlers of the element a page's `tab` holds while the page has no child.
