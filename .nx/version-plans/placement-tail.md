---
__default__: patch
---

A commit that inserts or moves several children of a container that can only append, such as an `AdwPreferencesGroup`, now re-adds the children after the first changed position once, instead of once for each inserted or moved child. Mounting, clearing or removing a parent with many children is faster, because the renderer no longer copies the parent's child list for each child it places or removes.
