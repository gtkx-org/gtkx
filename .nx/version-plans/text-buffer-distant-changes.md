---
__default__: patch
---

A text buffer whose children or `text` change in places far apart, such as a log that drops its first line as it appends one, now writes only those changes instead of everything between them, so a selection and tags there stay.
