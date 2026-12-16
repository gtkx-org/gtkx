---
__default__: patch
---

`GstGL.GLShader.setUniform2fv`, `3fv`, `4fv`, `2iv`, `3iv` and `4iv` and `GstAudio.AudioRingBuffer.commit`, `read` and `vfuncCommit` are no longer bound: set each array element by its indexed name, such as `"colors[1]"`, with `setUniform4f` and its siblings, and pass audio through a sink.
