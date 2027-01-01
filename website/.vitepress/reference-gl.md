# @gtkx/gl

OpenGL 4.6 core bindings generated from the Khronos registry. Each command and constant maps to the C one of the same name, so the [Khronos OpenGL 4.6 reference](https://registry.khronos.org/OpenGL-Refpages/gl4/) documents its parameters and behavior.

## Names and types

- Commands drop the `gl` prefix and start in lowercase: `gl.clear` calls `glClear`.
- Constants drop `GL_`: `gl.COLOR_BUFFER_BIT` is `GL_COLOR_BUFFER_BIT`.
- Numeric GL types are `number`, except `GLint64` and `GLuint64`, which are `bigint`. `GLboolean` is `boolean`.
- Array parameters take typed-array views directly, with their byte length where the command takes a size, as in `gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, vertices, gl.STATIC_DRAW)`.
- `shaderSource` takes `null` as its lengths to read each source to its end, as `NULL` does in C: `gl.shaderSource(shader, 1, [source], null)`. Explicit lengths count UTF-8 bytes, so `[source.length]`, which counts UTF-16 code units, truncates any source with a non-ASCII character, even one in a comment.
- Context state and implementation limits are read with `getParameter` and `getIndexedParameter`, as in WebGL 2, instead of `getIntegerv` and the other generic queries, which are not exported. Object state is read with the query for its object, such as `getShaderiv` or `getProgramiv`.

Your editor's completions list every exported binding. Object creation and deletion also have singular helpers: `gl.genBuffer()` returns one name, while `gl.genBuffers(count)` returns an array.

## Argument checks

A command throws a `RangeError`, without calling OpenGL, when its arguments would make OpenGL read or write memory outside them. Errors that OpenGL detects itself are reported by `gl.getError()` as usual. A command throws when:

- a typed array or array is shorter than the size, count or element count its call reads or writes. Pixel transfers are sized from the format, type, dimensions and the current pack or unpack state, as in WebGL. A format and type the bindings cannot size, and a compressed upload while the `UNPACK_COMPRESSED_BLOCK_*` state is not 0, throw too;
- `null` stands for data OpenGL would read or write. `null` is accepted where OpenGL reads no data, as in `texImage2D` and `bufferData`, and as offset 0 while a buffer is bound to `PIXEL_PACK_BUFFER` or `PIXEL_UNPACK_BUFFER`;
- a pixel read or upload takes a typed array while a buffer is bound to `PIXEL_PACK_BUFFER` or `PIXEL_UNPACK_BUFFER`, as in WebGL 2, or `getQueryObjectiv` or one of its variants runs while a buffer is bound to `QUERY_BUFFER`;
- a pixel read or upload takes a byte offset in place of its data while no buffer is bound to `PIXEL_PACK_BUFFER` or `PIXEL_UNPACK_BUFFER`, or an offset that is negative, is not a safe integer or makes the transfer run past the end of the bound buffer, as in WebGL 2;
- a count or length goes past the strings given, as in `shaderSource` and `objectLabel`;
- a vertex attribute offset is not 0 with no buffer bound to `ARRAY_BUFFER`, an indexed draw has no buffer bound to `ELEMENT_ARRAY_BUFFER`, an indirect draw has none bound to `DRAW_INDIRECT_BUFFER`, or a draw finds an enabled vertex attribute array without a buffer. The bindings support no client-side vertex arrays;
- a draw would read a vertex, an instance or an index past the end of the buffers it draws from, as in WebGL. Every enabled vertex attribute array is checked, whether or not the program reads it.

To check draws, the bindings keep track of the size of each buffer, the indices held by element array buffers and the state of each vertex array. Commands that draw or change that state need a current `GdkGLContext`, take only buffer and vertex array names created through these bindings, and throw when GTK or other code changed the bound vertex array or buffer behind them. As in WebGL 2, a buffer that has held indices cannot be bound as other data, or the reverse, and it takes no data from a view of a `SharedArrayBuffer`. Indirect draws are checked by reading their commands back from the buffer, which needs desktop OpenGL 4.2 or later. The transform feedback draws are not available: draw the captured vertices with `drawArrays`, taking the count from a `TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN` query.

Buffers cannot be mapped: write and read their contents with `bufferSubData` and `getBufferSubData`, which also reads buffers in OpenGL ES 3.0 and later contexts. Read a texture image back with `getnTexImage`, `getTextureImage`, `getnCompressedTexImage` or `getCompressedTextureImage`, which take the destination's size. A query such as `getProgramiv` returns the first value of a property that has several.

Apart from these checks, only the readers below differ from C: the info-log readers read the whole log and return it as a string, `getDebugMessageLog` empties the debug message log and returns its messages as objects, `getUniformfv`, `getUniformiv`, `getUniformuiv` and `getUniformdv` return as many values as the uniform's type has, and `getParameter` and `getIndexedParameter` return a value whose type follows the name they read.
