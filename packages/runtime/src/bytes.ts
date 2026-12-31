import type { ExternalObject, Handle } from "./native.js";
import { bind } from "./bind.js";
import { boxedT, bufferT, uint64T } from "./descriptors.js";
import { LIB } from "./library.js";

const BYTES_T = boxedT("GBytes", { ownership: "full", sharedLibrary: LIB, getTypeFnName: "g_bytes_get_type" });
const copyBytes = bind(LIB, "g_bytes_new", [bufferT, uint64T], BYTES_T);

const newBytes = (contents: Uint8Array): ExternalObject<Handle> =>
    copyBytes(contents, contents.byteLength) as ExternalObject<Handle>;

export { newBytes };
