import type { ExternalObject, Handle } from "./native.js";

declare const opaquePointerName: unique symbol;

/**
 * A native pointer that a library names `TName`, such as `"Gst.ClockID"`. The library hands it out
 * and takes it back; JavaScript can pass it on but cannot read it, write through it, or turn it
 * into an address. A call that takes one accepts only a handle a function, callback or signal
 * handed out under the same name, and throws for any other.
 */
type OpaquePointer<TName extends string> = ExternalObject<Handle> & { readonly [opaquePointerName]: TName };

export type { OpaquePointer };
