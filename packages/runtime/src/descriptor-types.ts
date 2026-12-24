import type { Descriptor as NativeDescriptor, Ownership } from "./native.js";

/** @inline */
type NativeCallbackDescriptor = Extract<NativeDescriptor, { kind: "callback" }>;
/** @inline */
type CallbackDefaults = "scope" | "hasDestroy" | "destroyKind" | "hasUserData";
/** @inline */
type InstanceDefaults = "isCallerAllocated" | "isInline" | "isValueSafe";
/** @inline */
type ArrayDefaults = "elementOwnership" | "isBytes" | "isCallerAllocated" | "isZeroTerminated";
/** @inline */
type OptionalMetadata<T, Keys extends keyof T> = Omit<T, Keys> & Partial<Pick<T, Keys>>;
/** @inline */
type BytesDescriptor = Omit<Extract<NativeDescriptor, { kind: "bytes" }>, "isText">;
/** @inline */
type BufferDescriptor = Omit<OptionalMetadata<Extract<NativeDescriptor, { kind: "buffer" }>, "ownership">, "name"> & {
    /** The name of the pointer type, which only the runtime's own `opaquePointerT` makes. */
    name?: symbol;
};
/** @inline */
type ObjectDescriptor = Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: "object" }>, "isCallScoped">,
    "typeResolver"
> & {
    typeName?: string;
};
/** @inline */
type RecordDescriptor<Kind extends "boxed" | "struct"> = Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: Kind }>, InstanceDefaults>,
    "abiFields" | "typeResolver" | "hasTypeGetter" | "freeResolver" | "copyResolver" | "copyConverter"
>;
/** @inline */
interface BoxedDescriptor extends RecordDescriptor<"boxed"> {
    abiFields?: Descriptor[];
    sharedLibrary?: string;
    getTypeFnName?: string;
    freeFnName?: string;
}
/** @inline */
interface StructDescriptor extends RecordDescriptor<"struct"> {
    abiFields?: Descriptor[];
    sharedLibrary?: string;
    copyFnName?: string;
    freeFnName?: string;
    copyStrategy?: string;
}
/** @inline */
type FundamentalDescriptor = Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: "fundamental" }>, InstanceDefaults>,
    "refResolver" | "unrefResolver" | "unrefLabel" | "typeResolver"
> & {
    sharedLibrary: string;
    refFnName: string;
    unrefFnName: string;
    typeName?: string;
};
/** @inline */
interface ArrayDescriptor extends Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: "array" }>, ArrayDefaults>,
    "itemDescriptor"
> {
    itemDescriptor: Descriptor;
    preserveNull?: boolean;
}
/** @inline */
interface ReferenceDescriptor extends Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: "ref" }>, "inout">,
    "innerDescriptor"
> {
    innerDescriptor: Descriptor;
}

type Descriptor =
    | Exclude<
          NativeDescriptor,
          {
              kind:
                  | "buffer"
                  | "bytes"
                  | "object"
                  | "boxed"
                  | "struct"
                  | "fundamental"
                  | "array"
                  | "hashtable"
                  | "callback"
                  | "bigint64"
                  | "biguint64"
                  | "reference"
                  | "ref";
          }
      >
    | { kind: "int64" }
    | { kind: "uint64" }
    | { kind: "bigint64" }
    | { kind: "biguint64" }
    | BufferDescriptor
    | BytesDescriptor
    | (Omit<BytesDescriptor, "kind"> & { kind: "string" })
    | ObjectDescriptor
    | BoxedDescriptor
    | StructDescriptor
    | FundamentalDescriptor
    | { kind: "indirect"; innerDescriptor: Descriptor; ownership: Ownership }
    | { kind: "pointerValue"; innerDescriptor: Descriptor }
    | { kind: "boolean" }
    | { kind: "unichar" }
    | {
          kind: "enum";
          sharedLibrary: string;
          getTypeFnName: string;
          isSigned: boolean;
          name?: string;
          members?: number[];
      }
    | {
          kind: "flags";
          sharedLibrary: string;
          getTypeFnName: string;
          isSigned: boolean;
          name?: string;
          refusedBits?: number;
      }
    | ArrayDescriptor
    | (Omit<Extract<NativeDescriptor, { kind: "hashtable" }>, "keyDescriptor" | "valueDescriptor"> & {
          keyDescriptor: Descriptor;
          valueDescriptor: Descriptor;
      })
    | (Omit<NativeCallbackDescriptor, "signature" | "releaseWithCompletion" | "fallbackResolver" | CallbackDefaults> &
          Partial<Pick<NativeCallbackDescriptor, CallbackDefaults>> & {
              argDescriptors: Descriptor[];
              returnDescriptor: Descriptor;
              /** Names the callback type, such as `Gtk.TreeListModelCreateModelFunc`, in errors for results its native caller cannot take. */
              name?: string;
              userDataIndex?: number;
              canThrow?: boolean;
              /** Integer a call returns when GTKX skips it instead of running JavaScript; zero by default. */
              fallbackReturn?: number;
              /**
               * Position of the argument a call returns when GTKX skips it instead of running JavaScript. The return
               * value has the argument's type and ownership, so `fallbackReturn` does not apply.
               */
              fallbackArgIndex?: number;
              /**
               * Position of the argument that holds the values of the signal emission a call is for, the emitter first.
               * GTKX skips a call for an emitter whose JavaScript object was garbage-collected.
               */
              emissionValuesIndex?: number;
              /** Library `fallbackFnName` is resolved in. */
              sharedLibrary?: string;
              /**
               * C function a call runs in its place when GTKX skips it instead of running JavaScript. It takes the
               * call's arguments and returns its result, so `fallbackReturn` does not apply.
               */
              fallbackFnName?: string;
              /** Integer a call that can throw returns when its JavaScript throws; zero by default. */
              errorReturn?: number;
              userDataArgIndex?: number;
              destroyArgIndex?: number;
          })
    | ReferenceDescriptor;

export type { Descriptor };
