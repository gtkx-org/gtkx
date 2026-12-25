import type { RawNode } from "./parse.js";
import type { PrimitiveCategory } from "./primitives.js";

type TypeId = {
    nsId: number;
    id: number;
};

type ListFlavor = (typeof LIST_FLAVOR_BY_NAME)[keyof typeof LIST_FLAVOR_BY_NAME];

type PrimitiveType = {
    kind: "primitive";
    category: PrimitiveCategory;
};

type VarargsType = {
    kind: "varargs";
};

type CArrayType = {
    kind: "carray";
    element: TypeId;
    elementCType: string | undefined;
    arrayCType: string | undefined;
    lengthParameterIndex: number | undefined;
    fixedSize: number | undefined;
    isZeroTerminated: boolean;
};

type ListType = {
    kind: "list";
    flavor: ListFlavor;
    element: TypeId;
};

type HashTableType = {
    kind: "hashtable";
    key: TypeId;
    value: TypeId;
};

type StructuralType = PrimitiveType | VarargsType | CArrayType | ListType | HashTableType;

type ParseContext = {
    nsId: number;
    /** Whether `future.v3NullableReturns` is on. */
    hasNullableReturns: boolean;
    /** Whether `future.v3ExactOutputTypes` is on. */
    hasExactOutputs: boolean;
    /** Whether `future.v3ExactHandlerTypes` is on. */
    hasExactHandlers: boolean;
    findType(name: string): TypeId;
    addPrimitive(category: PrimitiveCategory): TypeId;
    addVarargs(): TypeId;
    addContainer(type: CArrayType | ListType | HashTableType): TypeId;
    /**
     * Adds a callback a field or parameter declares inline. `owner`, such as `GtkWidgetClass.compute_expand` for a
     * vtable slot, names its parameters in the override tables.
     */
    addAnonymousCallback(node: RawNode, owner?: string): TypeId;
};

const LIST_FLAVOR_BY_NAME = {
    "GLib.List": "glist",
    "GLib.SList": "gslist",
    "GLib.PtrArray": "gptrarray",
    "GLib.Array": "garray",
    "GLib.ByteArray": "gbytearray",
} as const;

const hasUnknownArrayLength = (ref: CArrayType): boolean =>
    !ref.isZeroTerminated && ref.lengthParameterIndex === undefined && ref.fixedSize === undefined;

export {
    hasUnknownArrayLength,
    LIST_FLAVOR_BY_NAME,
    type TypeId,
    type ListFlavor,
    type CArrayType,
    type ListType,
    type HashTableType,
    type StructuralType,
    type ParseContext,
};
