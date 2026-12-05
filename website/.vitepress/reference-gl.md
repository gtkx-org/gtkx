# @gtkx/gl

OpenGL 4.6 core bindings generated from the Khronos registry. Each command and constant maps to the C one of the same name, so the [Khronos OpenGL 4.6 reference](https://registry.khronos.org/OpenGL-Refpages/gl4/) documents its parameters and behavior.

## Names and types

- Commands drop the `gl` prefix and start in lowercase: `gl.clear` calls `glClear`.
- Constants drop `GL_`: `gl.COLOR_BUFFER_BIT` is `GL_COLOR_BUFFER_BIT`.
- Numeric GL types are `number`, except `GLint64` and `GLuint64`, which are `bigint`. `GLboolean` is `boolean`.
- Array parameters take typed-array views directly, with their byte length where the command takes a size, as in `gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, vertices, gl.STATIC_DRAW)`.
- `shaderSource` takes `null` as its lengths to read each source to its end, as `NULL` does in C: `gl.shaderSource(shader, 1, [source], null)`. Explicit lengths count UTF-8 bytes, so `[source.length]`, which counts UTF-16 code units, truncates any source with a non-ASCII character, even one in a comment.
- Generic state queries such as `getIntegerv` are not exported. Use the typed query for the object you are inspecting, such as `getShaderiv` or `getProgramiv`.

Your editor's completions list every exported binding. Object creation and deletion also have singular helpers: `gl.genBuffer()` returns one name, while `gl.genBuffers(count)` returns an array.

Only the info-log readers below differ from C: they read the whole log and return it as a string.
