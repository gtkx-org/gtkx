import type { Descriptor as NativeDescriptor, Ownership } from "./native.js";

type NativeCallbackDescriptor = Extract<NativeDescriptor, { kind: "callback" }>;
type CallbackDefaults = "scope" | "hasDestroy" | "destroyKind" | "hasUserData";
type InstanceDefaults = "isCallerAllocated" | "isInline" | "isValueSafe";
type ArrayDefaults = "elementOwnership" | "isBytes" | "isCallerAllocated" | "isZeroTerminated";
type OptionalMetadata<T, Keys extends keyof T> = Omit<T, Keys> & Partial<Pick<T, Keys>>;
type BytesDescriptor = Omit<Extract<NativeDescriptor, { kind: "bytes" }>, "isText">;

type BufferDescriptor = Omit<OptionalMetadata<Extract<NativeDescriptor, { kind: "buffer" }>, "ownership">, "name"> & {
    name?: symbol;
};

type ObjectDescriptor = Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: "object" }>, "isCallScoped">,
    "typeResolver"
> & {
    typeName?: string;
};

type RecordDescriptor<Kind extends "boxed" | "struct"> = Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: Kind }>, InstanceDefaults>,
    "abiFields" | "typeResolver" | "hasTypeGetter" | "freeResolver" | "copyResolver" | "copyConverter"
>;

interface BoxedDescriptor extends RecordDescriptor<"boxed"> {
    abiFields?: Descriptor[];
    sharedLibrary?: string;
    getTypeFnName?: string;
    freeFnName?: string;
    isUnpacked?: boolean;
}

interface StructDescriptor extends RecordDescriptor<"struct"> {
    abiFields?: Descriptor[];
    sharedLibrary?: string;
    copyFnName?: string;
    freeFnName?: string;
    copyStrategy?: string;
}

type FundamentalDescriptor = Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: "fundamental" }>, InstanceDefaults>,
    "refResolver" | "unrefResolver" | "unrefLabel" | "typeResolver"
> & {
    sharedLibrary: string;
    refFnName: string;
    unrefFnName: string;
    typeName?: string;
};

interface ArrayDescriptor extends Omit<
    OptionalMetadata<Extract<NativeDescriptor, { kind: "array" }>, ArrayDefaults>,
    "itemDescriptor"
> {
    itemDescriptor: Descriptor;
    preserveNull?: boolean;
}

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
              name?: string;
              userDataIndex?: number;
              hiddenArgs?: number[];
              canThrow?: boolean;
              fallbackReturn?: number;
              fallbackArgIndex?: number;
              emissionValuesIndex?: number;
              sharedLibrary?: string;
              fallbackFnName?: string;
              errorReturn?: number;
              userDataArgIndex?: number;
              destroyArgIndex?: number;
          })
    | ReferenceDescriptor;

export type { Descriptor };
