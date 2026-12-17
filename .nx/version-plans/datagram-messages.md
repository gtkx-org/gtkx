---
__default__: patch
---

Some functions gave way to ones that work: use `Gio.Socket.receiveBytesFrom` instead of `receiveMessages`, `Vte.Terminal.getTextFormat` and `getTextRangeFormat` instead of `getText`, `getTextRange` and `getTextIncludeTrailingSpaces`, `OSTree.Repo.traverseCommit` instead of `traverseReachableRefs`, and `GstGL.GLShader.setUniform4f` and its siblings with a name such as `"colors[1]"` instead of `setUniform4fv` and its siblings.
