---
__default__: patch
---

A catalog created before the app's first plural message now gets the `Plural-Forms` header for its locale, or the placeholder when `msginit` has no rule for it. GTKX also adds that header to an existing catalog that lacks one before merging new messages into it, so plural messages no longer reach a catalog without a plural rule.
