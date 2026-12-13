/**
 * The callback parameters, keyed by `<callback C type>:<parameter>`, that borrow the GStreamer mini object they receive
 * as a virtual method does, rather than holding a reference of their own: their caller lends it for the call and writes
 * to it while the callback runs, which needs the caller's reference to be the only one. GIR does not say which callers
 * do.
 */
const BORROWED_PARAMETERS: ReadonlySet<string> = new Set(["GstBufferForeachMetaFunc:buffer"]);

export { BORROWED_PARAMETERS };
