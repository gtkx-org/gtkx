---
__default__: patch
---

An app that keeps a source view and the completion contexts its JavaScript provider received no longer logs `gtk_text_buffer_delete_mark` criticals when it exits, because GTKX now releases each context before the view.
