---
__default__: patch
---

An app that runs while an RPM or Debian package update replaces its files can still open its `React.lazy` components. Before, it could crash on a mix of both versions.
