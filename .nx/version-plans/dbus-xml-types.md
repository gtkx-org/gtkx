---
__default__: patch
---

The types of D-Bus introspection XML now read tags whose attributes span several lines, and give signals their arguments in projects without `strictNullChecks`. An implementation that has a placeholder member for a signal in such a tag must now remove it.
