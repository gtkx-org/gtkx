---
__default__: patch
---

Native calls cost less CPU: string and number arrays that a call returns cross in one buffer, and callbacks that receive an object, property accesses on registered classes and wrapping a render node take less work.
