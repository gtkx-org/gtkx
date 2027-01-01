import type { FutureTypes } from "@gtkx/runtime";
import { type Descriptor, isByteArraySource, t } from "@gtkx/runtime/internal";
import { Bytes, Variant as GeneratedVariant, VariantBuilder, VariantType } from "../glib.js";

/** JavaScript type every GVariant basic type code unpacks to, with a nested variant held as `Nested`. */
type BasicValueMap<Nested> = {
    /** Boolean, held as a single byte reading 0 or 1. */
    b: boolean;
    /** Unsigned byte. */
    y: number;
    /** Signed 16-bit integer. */
    n: number;
    /** Unsigned 16-bit integer. */
    q: number;
    /** Signed 32-bit integer. */
    i: number;
    /** Unsigned 32-bit integer. */
    u: number;
    /** Index into the file descriptor list a message has. */
    h: number;
    /** Double precision floating point number. */
    d: number;
    /** Signed 64-bit integer. */
    x: bigint;
    /** Unsigned 64-bit integer. */
    t: bigint;
    /** UTF-8 string, under no further constraint on what it holds. */
    s: string;
    /** D-Bus object path. */
    o: string;
    /** GVariant type signature. */
    g: string;
    /** Boxed variant holding a value of any type. */
    v: Nested;
};

/** Single-character code of one of the GVariant basic types in {@link BasicValueMap}. */
type BasicCode = keyof BasicValueMap<unknown>;
/** JavaScript type a byte array (`ay`) unpacks to. */
type VariantByteArray = ReturnType<Bytes["unrefToArray"]>;
/** Values a byte array (`ay`) packs from. */
type ByteArrayInput<Flags> = string | Uint8Array | ArrayInput<number[], Flags>;
/** The array or tuple type `Items`, `readonly` when `Flags` includes `v3WiderPropTypes`. */
type ArrayInput<Items extends unknown[], Flags> = "v3WiderPropTypes" extends Flags ? Readonly<Items> : Items;

/**
 * Parses the element type of an array, yielding the array type it produces and the rest of the string. An array of
 * bytes yields the byte array type instead of `number[]`.
 */
type ParseArray<S extends string, Bytes, Nested, IsInput extends boolean> = S extends `y${infer Rest}`
    ? [Bytes, Rest]
    : Parse<S, Bytes, Nested, IsInput> extends [infer V, infer R extends string]
      ? [V[], R]
      : never;

/** Parses the element type of a maybe, yielding the nullable type it produces and the rest of the string. */
type ParseMaybe<S extends string, Bytes, Nested, IsInput extends boolean> =
    Parse<S, Bytes, Nested, IsInput> extends [infer V, infer R extends string] ? [V | null, R] : never;

/** Collects tuple member types into `Acc` up to the closing parenthesis, yielding them and the rest of the string. */
type ParseTuple<
    S extends string,
    Bytes,
    Nested,
    IsInput extends boolean,
    Acc extends unknown[],
> = S extends `)${infer Rest}`
    ? [Acc, Rest]
    : [Parse<S, Bytes, Nested, IsInput>] extends [never]
      ? never
      : Parse<S, Bytes, Nested, IsInput> extends [infer V, infer R extends string]
        ? ParseTuple<R, Bytes, Nested, IsInput, [...Acc, V]>
        : never;

/** Types a dictionary entry key can hold. */
type DictKey = string | number | bigint | boolean;

/** Parses the key and value types of a dictionary entry, yielding them and the rest of the string after its brace. */
type ParsePair<S extends string, Bytes, Nested, IsInput extends boolean> =
    Parse<S, Bytes, Nested, IsInput> extends [infer K, infer R1 extends string]
        ? Parse<R1, Bytes, Nested, IsInput> extends [infer V, infer R2 extends string]
            ? R2 extends `}${infer R3}`
                ? [K] extends [DictKey]
                    ? [K, V, R3]
                    : never
                : never
            : never
        : never;

/**
 * Parses a dictionary entry into a record, plus the rest of the string. The record a dictionary with boolean keys packs
 * from takes only the keys `"true"` and `"false"`.
 */
type ParseDict<S extends string, Bytes, Nested, IsInput extends boolean> =
    ParsePair<S, Bytes, Nested, IsInput> extends [infer K, infer V, infer R extends string]
        ? [[IsInput, K] extends [true, boolean] ? Partial<Record<"true" | "false", V>> : Record<string, V>, R]
        : never;

/** Parses a standalone dictionary entry into a key and value pair, yielding it and the rest of the string. */
type ParseEntry<S extends string, Bytes, Nested, IsInput extends boolean> =
    ParsePair<S, Bytes, Nested, IsInput> extends [infer K, infer V, infer R extends string] ? [[K, V], R] : never;

/** Parses what follows an `a` as a dictionary when it opens an entry, and as a plain array otherwise. */
type ParseArrayOrDict<S extends string, Bytes, Nested, IsInput extends boolean> = S extends `{${infer Rest}`
    ? ParseDict<Rest, Bytes, Nested, IsInput>
    : ParseArray<S, Bytes, Nested, IsInput>;

/**
 * Parses the type at the head of `S`, yielding the JavaScript type it unpacks to, or packs from when `IsInput` is
 * `true`, and the rest of the string, or `never` when the string is malformed.
 */
type Parse<S extends string, Bytes, Nested, IsInput extends boolean> = S extends `a${infer Rest}`
    ? ParseArrayOrDict<Rest, Bytes, Nested, IsInput>
    : S extends `m${infer Rest}`
      ? ParseMaybe<Rest, Bytes, Nested, IsInput>
      : S extends `(${infer Rest}`
        ? ParseTuple<Rest, Bytes, Nested, IsInput, []>
        : S extends `{${infer Rest}`
          ? ParseEntry<Rest, Bytes, Nested, IsInput>
          : S extends `${infer C}${infer Rest}`
            ? C extends BasicCode
                ? [BasicValueMap<Nested>[C], Rest]
                : never
            : never;

/** JavaScript type a type string `S` describes, or `unknown` when `S` is not one complete type. */
type ParsedValue<S extends string, Bytes, Nested, IsInput extends boolean> = [
    Parse<S, Bytes, Nested, IsInput>,
] extends [never]
    ? unknown
    : Parse<S, Bytes, Nested, IsInput> extends [infer V, ""]
      ? V
      : unknown;

/**
 * JavaScript type a variant of type string `S` unpacks to, or `unknown` when `S` is not one complete type. A byte
 * array (`ay`) unpacks to {@link VariantByteArray}, dictionaries to records, and a nested variant (`v`) to the
 * `Variant` itself. Signed and unsigned 64-bit integers unpack as exact `bigint` values.
 */
type VariantValue<S extends string> = ParsedValue<S, VariantByteArray, Variant, false>;

type InputValue<Value, Flags> = Value extends GeneratedVariant
    ? Value
    : Value extends Uint8Array
      ? ByteArrayInput<Flags>
      : Value extends bigint
        ? bigint | number
        : Value extends unknown[]
          ? ArrayInput<{ [Key in keyof Value]: InputValue<Value[Key], Flags> }, Flags>
          : Value extends object
            ? { [Key in keyof Value]: InputValue<Value[Key], Flags> }
            : Value;

/**
 * Values accepted by the variant constructor for type string `S`, or `unknown` for a dynamic signature.
 * Byte arrays accept strings, `Uint8Array`, or byte arrays; 64-bit integers accept `bigint` or safe integer numbers;
 * a dictionary with boolean keys takes only the keys `"true"` and `"false"`. Arrays are `readonly` when `Flags`, the
 * project's `future` flags unless given, includes `v3WiderPropTypes`; the constructor takes them `readonly` either way.
 */
type VariantInput<S extends string, Flags = keyof FutureTypes> = InputValue<
    ParsedValue<S, VariantByteArray, Variant, true>,
    Flags
>;

/**
 * Type of what `Value` holds under `Key`: an item of an array or a tuple, or a value of a dictionary. An array holds
 * nothing under a name, and an `unknown` value holds `unknown`.
 */
type InputMember<Value, Key> = Value extends readonly unknown[]
    ? Key extends keyof Value
        ? Value[Key]
        : Key extends `${number}`
          ? Value[number]
          : never
    : Value extends { readonly [key: string]: infer Member }
      ? Member
      : unknown extends Value
        ? unknown
        : never;

/**
 * `Value`, for a parameter whose type depends on another argument of the same call. TypeScript checks a callback inside
 * an array or object literal before it knows `Value`, and takes a tuple the callback returns for an array unless the
 * parameter's type has members by then. The second part of the union gives it those members, and is `never` once `Value`
 * is known.
 */
type ContextualInput<Value> =
    | Value
    | ([Value] extends [unknown]
          ? never
          : readonly [] | { readonly [Key in string | keyof Value]: ContextualInput<InputMember<Value, Key>> });

/** What a call packs into a variant of type string `S`: a {@link VariantInput}, whose arrays may be `readonly`. */
type PackedInput<S extends string> = ContextualInput<VariantInput<S> | VariantInput<S, "v3WiderPropTypes">>;
/**
 * JavaScript type a variant of type string `S` unpacks to when every nested variant is unwrapped as well, so a `v`
 * reads as `unknown`.
 */
type RecursiveVariantValue<S extends string> = ParsedValue<S, VariantByteArray, unknown, false>;

/** Shallowly unpacked values, retaining variants for container children. */
type ShallowVariantValue<S extends string> =
    unknown extends VariantValue<S>
        ? unknown
        : S extends "ay"
          ? VariantByteArray
          : S extends `a{${string}}`
            ? Record<string, Variant>
            : S extends `a${string}`
              ? Variant[]
              : S extends `m${string}`
                ? Variant | null
                : S extends `(${string})` | `{${string}}`
                  ? VariantValue<S> extends infer Tuple extends unknown[]
                      ? { [Key in keyof Tuple]: Variant }
                      : unknown
                  : VariantValue<S>;

/**
 * A variant with unpacked types inferred from its constructor signature. An explicit method type argument
 * describes the expected signature for variants returned by native functions; it does not validate the value.
 */
type Variant<S extends string = string> = GeneratedVariant<S>;

type VariantStatics = Omit<typeof GeneratedVariant, "new"> & {
    /** Packs a value using its GVariant type signature, like the constructor. */
    new: <S extends string>(typeString: S, value: PackedInput<S>) => Variant<NoInfer<S>>;
    /**
     * Parses a variant from the text form that `print` produces. `text` must hold one value and nothing else but
     * whitespace.
     *
     * @param type the type the value must have, or `null` to infer it from the text
     * @param text the text form of the value
     * @returns the parsed variant
     * @throws A `GLib.Error` in the `GLib.VariantParseError` domain when `text` does not hold exactly one value of
     * `type`.
     */
    parse: (type: VariantType | null, text: string) => Variant;
};

/** The native variant class with GJS-compatible construction and its existing native factory methods. */
type VariantConstructor = VariantStatics & {
    /** Packs a value using its GVariant type signature. Signed and unsigned 64-bit values unpack as `bigint`. */
    new <S extends string>(typeString: S, value: PackedInput<S>): Variant<NoInfer<S>>;
};

type VariantFormat = { format: string; types: Descriptor[] };
type NodeFormats = { packed: VariantFormat; unpacked: VariantFormat };
type BasicNode = NodeFormats & { kind: "basic"; code: BasicCode };
type MaybeNode = NodeFormats & { kind: "maybe"; elementType: VariantType; element: VariantTypeNode };

type TupleNode = NodeFormats & {
    kind: "tuple";
    items: VariantTypeNode[];
    create: (values: unknown[]) => unknown;
    read: (variant: Variant) => unknown[];
};

type ElementCalls = {
    type: VariantType;
    add: (values: unknown[], builder: VariantBuilder) => unknown;
    readElement: (variant: Variant, index: number) => unknown[];
};

type ArrayNode = NodeFormats & ElementCalls & { kind: "array"; element: VariantTypeNode };
type DictNode = NodeFormats & ElementCalls & { kind: "dict"; key: BasicNode; element: TupleNode };
type VariantTypeNode = BasicNode | MaybeNode | TupleNode | ArrayNode | DictNode;
type CallArg = { type: Descriptor; isRequired?: boolean };

declare module "../glib.js" {
    interface Variant<S extends string = string> {
        /**
         * Unpacks the outer container, retaining child variants; dictionary keys are unpacked. Byte arrays unpack to
         * `Uint8Array`. An optional type argument describes the expected signature without validating it.
         */
        unpack<Type extends string = S>(): ShallowVariantValue<Type>;
        /**
         * Unpacks containers recursively, retaining variants inside `v` values. Dictionaries become objects keyed by
         * each key's string form, so numeric keys work too. An optional type argument describes the expected signature
         * without validating it.
         */
        deepUnpack<Type extends string = S>(): VariantValue<Type>;
        /** GJS compatibility alias for {@link deepUnpack}. */
        deep_unpack<Type extends string = S>(): VariantValue<Type>;
        /**
         * Unpacks containers and nested variants recursively. Dictionaries become objects keyed by each key's string
         * form, so numeric keys work too. An optional type argument describes the expected signature without validating
         * it.
         */
        recursiveUnpack<Type extends string = S>(): RecursiveVariantValue<Type>;
    }
}

const LIBRARY = "libgobject-2.0.so.0,libglib-2.0.so.0";
const STRING_CODES = "sog";
const NARROW_CODES = "ynq";

const CONTAINER_PARSERS: Record<string, (source: string, start: number) => [VariantTypeNode, number]> = {
    a: parseArrayNode,
    m: parseMaybeNode,
    "(": parseTupleNode,
    "{": parseEntryNode,
};

const parsedTypes: Map<string, VariantTypeNode> = new Map();

const unpackBasic: Record<BasicCode, (variant: Variant) => unknown> = {
    b: (variant) => variant.getBoolean(),
    y: (variant) => variant.getByte(),
    n: (variant) => variant.getInt16(),
    q: (variant) => variant.getUint16(),
    i: (variant) => variant.getInt32(),
    u: (variant) => variant.getUint32(),
    h: (variant) => variant.getHandle(),
    d: (variant) => variant.getDouble(),
    x: (variant) => variant.getInt64(),
    t: (variant) => variant.getUint64(),
    s: (variant) => variant.getString()[0],
    o: (variant) => variant.getString()[0],
    g: (variant) => variant.getString()[0],
    v: (variant) => variant.getVariant(),
};

const packBasic: Record<BasicCode, (value: unknown) => Variant> = {
    b: (value) => Variant.newBoolean(value as boolean),
    y: (value) => Variant.newByte(value as number),
    n: (value) => Variant.newInt16(value as number),
    q: (value) => Variant.newUint16(value as number),
    i: (value) => Variant.newInt32(value as number),
    u: (value) => Variant.newUint32(value as number),
    h: (value) => Variant.newHandle(value as number),
    d: (value) => Variant.newDouble(value as number),
    x: (value) => Variant.newInt64(value as bigint),
    t: (value) => Variant.newUint64(value as bigint),
    s: (value) => Variant.newString(value as string),
    o: (value) => Variant.newObjectPath(value as string),
    g: (value) => Variant.newSignature(value as string),
    v: (value) => Variant.newVariant(value as Variant),
};

const variantDescriptor = (ownership: "borrowed" | "full"): Descriptor =>
    t.fundamental(LIBRARY, "g_variant_ref_sink", "g_variant_unref", {
        ownership,
        typeName: "GVariant",
        fallbackClass: () => GeneratedVariant,
    });

const BORROWED_VARIANT = variantDescriptor("borrowed");
const OWNED_VARIANT = variantDescriptor("full");
const FORMAT_ARG: CallArg = { type: t.string("borrowed") };
const VARIANT_ARG: CallArg = { type: BORROWED_VARIANT, isRequired: true };

const BUILDER_ARG: CallArg = {
    type: t.boxed("GVariantBuilder", {
        sharedLibrary: LIBRARY,
        getTypeFnName: "g_variant_builder_get_type",
        isRefCounted: true,
    }),
    isRequired: true,
};

const BASIC_TYPES: Record<BasicCode, Descriptor> = {
    b: t.boolean,
    y: t.uint8,
    n: t.int16,
    q: t.uint16,
    i: t.int32,
    u: t.uint32,
    h: t.int32,
    d: t.float64,
    x: t.bigint64,
    t: t.biguint64,
    s: t.string("borrowed"),
    o: t.string("borrowed"),
    g: t.string("borrowed"),
    v: OWNED_VARIANT,
};

const isBasicCode = (code: string): code is BasicCode => code in BASIC_TYPES;
const invalidType = (source: string): Error => new Error(`Invalid GVariant type string "${source}"`);

const bindPacker = (
    symbol: string,
    target: CallArg[],
    returns: Descriptor,
    { format, types }: VariantFormat,
): ((values: unknown[], ...inputs: unknown[]) => unknown) => {
    const pack = t.fn(LIBRARY, symbol, () => ({
        args: [...target, FORMAT_ARG, ...types.map((type) => ({ type, isRequired: true, name: "value" }))],
        returns,
        fixedArgCount: target.length + 1,
    }));

    return (values, ...inputs) => pack(...inputs, format, ...values);
};

const bindUnpacker = (
    symbol: string,
    target: CallArg[],
    { format, types }: VariantFormat,
): ((...inputs: unknown[]) => unknown[]) => {
    const unpack = t.fn(LIBRARY, symbol, () => ({
        args: [...target, FORMAT_ARG, ...types.map((type) => ({ type, direction: "out" as const }))],
        returns: t.void,
        fixedArgCount: target.length + 1,
    }));

    return (...inputs) => {
        const values = unpack(...inputs, format);

        return types.length === 1 ? [values] : (values as unknown[]);
    };
};

const elementCalls = (typeString: string, { packed, unpacked }: VariantTypeNode): ElementCalls => ({
    type: VariantType.new(typeString),
    add: bindPacker("g_variant_builder_add", [BUILDER_ARG], t.void, packed),
    readElement: bindUnpacker("g_variant_get_child", [VARIANT_ARG, { type: t.uint64 }], unpacked),
});

const variantFormats = (typeString: string): NodeFormats => ({
    packed: { format: `@${typeString}`, types: [BORROWED_VARIANT] },
    unpacked: { format: `@${typeString}`, types: [OWNED_VARIANT] },
});

const parseBasicNode = (code: BasicCode): BasicNode => ({
    kind: "basic",
    code,
    packed: NARROW_CODES.includes(code)
        ? variantFormats(code).packed
        : { format: code, types: [code === "v" ? BORROWED_VARIANT : BASIC_TYPES[code]] },
    unpacked: { format: STRING_CODES.includes(code) ? `&${code}` : code, types: [BASIC_TYPES[code]] },
});

const tupleNode = (items: VariantTypeNode[], open: string, close: string): TupleNode => {
    const join = (formats: VariantFormat[]): VariantFormat => ({
        format: `${open}${formats.map(({ format }) => format).join("")}${close}`,
        types: formats.flatMap(({ types }) => types),
    });

    const packed = join(items.map((item) => item.packed));
    const unpacked = join(items.map((item) => item.unpacked));

    return {
        kind: "tuple",
        packed,
        unpacked,
        items,
        create: bindPacker("g_variant_new", [], BORROWED_VARIANT, packed),
        read: bindUnpacker("g_variant_get", [VARIANT_ARG], unpacked),
    };
};

const parsePair = (source: string, start: number): [BasicNode, VariantTypeNode, number] => {
    const [key, keyEnd] = parseNode(source, start);

    if (key.kind !== "basic" || key.code === "v") {
        throw invalidType(source);
    }

    const [value, valueEnd] = parseNode(source, keyEnd);

    if (source[valueEnd] !== "}") {
        throw invalidType(source);
    }

    return [key, value, valueEnd + 1];
};

function parseArrayNode(source: string, start: number): [VariantTypeNode, number] {
    if (source[start] === "{") {
        const [key, value, end] = parsePair(source, start + 1);
        const typeString = source.slice(start - 1, end);
        const element = tupleNode([key, value], "{", "}");

        return [
            { kind: "dict", key, element, ...variantFormats(typeString), ...elementCalls(typeString, element) },
            end,
        ];
    }

    const [element, end] = parseNode(source, start);
    const typeString = source.slice(start - 1, end);

    return [{ kind: "array", element, ...variantFormats(typeString), ...elementCalls(typeString, element) }, end];
}

function parseMaybeNode(source: string, start: number): [VariantTypeNode, number] {
    const [element, end] = parseNode(source, start);
    const elementType = VariantType.new(source.slice(start, end));

    return [{ kind: "maybe", elementType, element, ...variantFormats(source.slice(start - 1, end)) }, end];
}

function parseTupleNode(source: string, start: number): [VariantTypeNode, number] {
    const items: VariantTypeNode[] = [];
    let position = start;

    while (source[position] !== ")") {
        if (position >= source.length) {
            throw invalidType(source);
        }

        const [item, end] = parseNode(source, position);
        items.push(item);
        position = end;
    }

    return [tupleNode(items, "(", ")"), position + 1];
}

function parseEntryNode(source: string, start: number): [VariantTypeNode, number] {
    const [key, value, end] = parsePair(source, start);

    return [tupleNode([key, value], "{", "}"), end];
}

const parseNode = (source: string, start: number): [VariantTypeNode, number] => {
    const code = source[start];

    if (code === undefined) {
        throw invalidType(source);
    }

    const container = CONTAINER_PARSERS[code];

    if (container !== undefined) {
        return container(source, start + 1);
    }

    if (isBasicCode(code)) {
        return [parseBasicNode(code), start + 1];
    }

    throw invalidType(source);
};

const parseVariantType = (typeString: string): VariantTypeNode => {
    const cached = parsedTypes.get(typeString);

    if (cached !== undefined) {
        return cached;
    }

    const [node, end] = parseNode(typeString, 0);

    if (end !== typeString.length) {
        throw invalidType(typeString);
    }

    parsedTypes.set(typeString, node);

    return node;
};

const isByteArray = (node: ArrayNode): boolean => node.element.kind === "basic" && node.element.code === "y";

const unpackChildren = (variant: Variant): Variant[] =>
    Array.from({ length: variant.nChildren() }, (_, index) => variant.getChildValue(index));

const unpackElements = (node: ArrayNode | DictNode, variant: Variant, isRecursive: boolean): unknown[] =>
    Array.from({ length: variant.nChildren() }, (_, index) =>
        fromArguments(node.element, node.readElement(variant, index), isRecursive),
    );

const unpackNested = (variant: Variant): unknown =>
    unpackNode(parseVariantType(variant.getTypeString()), variant, true);

const fromArguments = (node: VariantTypeNode, values: unknown[], isRecursive: boolean): unknown => {
    if (node.kind === "tuple") {
        return node.items.map((item) => fromArguments(item, values, isRecursive));
    }

    const value = values.shift();

    if (node.kind !== "basic") {
        return unpackNode(node, value as Variant, isRecursive);
    }

    return node.code === "v" && isRecursive ? unpackNested(value as Variant) : value;
};

const unpackNode = (node: VariantTypeNode, variant: Variant, isRecursive: boolean): unknown => {
    switch (node.kind) {
        case "basic": {
            return fromArguments(node, [unpackBasic[node.code](variant)], isRecursive);
        }
        case "array": {
            return isByteArray(node)
                ? variant.getDataAsBytes().unrefToArray()
                : unpackElements(node, variant, isRecursive);
        }
        case "dict": {
            const entries = unpackElements(node, variant, isRecursive) as [unknown, unknown][];

            return Object.fromEntries(entries.map(([key, value]) => [String(key), value]));
        }
        case "tuple": {
            return fromArguments(node, node.read(variant), isRecursive);
        }
        case "maybe": {
            const child = variant.getMaybe();

            return child === null ? null : unpackNode(node.element, child, isRecursive);
        }
    }
};

const unpackShallow = (node: VariantTypeNode, variant: Variant): unknown => {
    if (node.kind === "maybe") {
        return variant.getMaybe();
    }

    if (node.kind === "dict") {
        return Object.fromEntries(
            unpackChildren(variant).map((entry) => [
                String(unpackBasic[node.key.code](entry.getChildValue(0))),
                entry.getChildValue(1),
            ]),
        );
    }

    return node.kind === "basic" || (node.kind === "array" && isByteArray(node))
        ? unpackNode(node, variant, false)
        : unpackChildren(variant);
};

const checkString = (value: unknown, isValid: (value: string) => boolean, description: string): unknown => {
    if (typeof value !== "string" || !isValid(value)) {
        throw new Error(`"${String(value)}" is not a valid GVariant ${description}`);
    }

    return value;
};

const toExactInteger = (value: unknown): unknown => {
    if (typeof value !== "number") {
        return value;
    }

    if (!Number.isSafeInteger(value)) {
        throw new RangeError("64-bit variant numbers must be safe integers; use bigint for larger values");
    }

    return BigInt(value);
};

const toBasicArgument = (code: BasicCode, value: unknown): unknown => {
    switch (code) {
        case "o": {
            return checkString(value, (path) => Variant.isObjectPath(path), "object path");
        }
        case "g": {
            return checkString(value, (signature) => Variant.isSignature(signature), "type signature");
        }
        case "x":
        case "t": {
            return toExactInteger(value);
        }
        default: {
            return value;
        }
    }
};

const dictEntries = (value: unknown): [string, unknown][] => {
    if (value === null || typeof value !== "object") {
        throw new TypeError("Variant dictionaries require a plain object");
    }

    const prototype: unknown = Object.getPrototypeOf(value);

    if (prototype !== null && Object.getPrototypeOf(prototype) !== null) {
        throw new TypeError("Variant dictionaries require a plain object");
    }

    return Object.entries(value);
};

const dictionaryKey = ({ code }: BasicNode, key: string): unknown => {
    if (STRING_CODES.includes(code)) {
        return key;
    }

    if (code === "x" || code === "t") {
        return BigInt(key);
    }

    if (code === "b") {
        if (key !== "true" && key !== "false") {
            throw new TypeError("Boolean dictionary keys must be true or false");
        }

        return key === "true";
    }

    return Number(key);
};

const packElements = (node: ArrayNode | DictNode, elements: unknown[]): Variant => {
    const builder = VariantBuilder.new(node.type);

    for (const element of elements) {
        node.add(toArguments(node.element, element), builder);
    }

    return builder.end();
};

const packByteArray = (node: ArrayNode, value: unknown): Variant => {
    if (typeof value === "string") {
        value = new TextEncoder().encode(`${value}\0`);
    }

    if (!isByteArraySource(value)) {
        throw new TypeError("Expected a string, Uint8Array, or array of byte values for a byte array (ay)");
    }

    return Variant.newFromBytes(node.type, Bytes.new(value));
};

const toArguments = (node: VariantTypeNode, value: unknown): unknown[] => {
    if (node.kind === "tuple") {
        if (!Array.isArray(value) || value.length !== node.items.length) {
            throw new TypeError(`Expected ${node.items.length} values for a variant tuple or dictionary entry`);
        }

        const values: unknown[] = value;

        return node.items.flatMap((item, index) => toArguments(item, values[index]));
    }

    return node.kind === "basic" && !NARROW_CODES.includes(node.code)
        ? [toBasicArgument(node.code, value)]
        : [packNode(node, value)];
};

const packNode = (node: VariantTypeNode, value: unknown): Variant => {
    switch (node.kind) {
        case "basic": {
            return packBasic[node.code](toBasicArgument(node.code, value));
        }
        case "array": {
            if (isByteArray(node)) {
                return packByteArray(node, value);
            }

            if (!Array.isArray(value)) {
                throw new TypeError("Expected an array of values for a variant array");
            }

            return packElements(node, value);
        }
        case "dict": {
            return packElements(
                node,
                dictEntries(value).map(([key, entry]) => [dictionaryKey(node.key, key), entry]),
            );
        }
        case "tuple": {
            return node.create(toArguments(node, value)) as Variant;
        }
        case "maybe": {
            return Variant.newMaybe(node.elementType, value === null ? null : packNode(node.element, value));
        }
    }
};

const createVariant = <S extends string>(typeString: S, value: PackedInput<S>): Variant<S> =>
    packNode(parseVariantType(typeString), value);

const variantParse = t.fn(LIBRARY, "g_variant_parse", () => ({
    args: [
        {
            type: t.boxed("GVariantType", {
                ownership: "borrowed",
                sharedLibrary: LIBRARY,
                getTypeFnName: "g_variant_type_get_gtype",
                isConst: true,
            }),
        },
        { type: t.string("borrowed"), isRequired: true },
        { type: t.string("borrowed") },
        { type: t.string("borrowed") },
    ],
    returns: OWNED_VARIANT,
    canThrow: true,
}));

const parse = (type: VariantType | null, text: string): Variant => variantParse(type, text, null, null) as Variant;

/**
 * Packs JavaScript values using GJS-compatible construction. Strings for `ay` become NUL-terminated UTF-8;
 * dictionaries use plain objects. Unlike GJS, 64-bit integers unpack as exact `bigint` values.
 */
const Variant: VariantConstructor = /* @__PURE__ */ (() =>
    new Proxy(GeneratedVariant, {
        get(target, property, receiver): unknown {
            if (property === "new") {
                return createVariant;
            }

            if (property === "parse") {
                return parse;
            }

            const value: unknown = Reflect.get(target, property, receiver);

            return value;
        },
        construct(_target, args: Parameters<typeof createVariant>): Variant {
            return createVariant(...args);
        },
    }) as typeof GeneratedVariant & VariantConstructor)();

const deepUnpack = function <S extends string = string>(this: GeneratedVariant): VariantValue<S> {
    return unpackNode(parseVariantType(this.getTypeString()), this, false) as VariantValue<S>;
};

GeneratedVariant.prototype.unpack = function <S extends string = string>(): ShallowVariantValue<S> {
    return unpackShallow(parseVariantType(this.getTypeString()), this) as ShallowVariantValue<S>;
};

GeneratedVariant.prototype.deepUnpack = deepUnpack;
GeneratedVariant.prototype.deep_unpack = deepUnpack;

GeneratedVariant.prototype.recursiveUnpack = function <S extends string = string>(): RecursiveVariantValue<S> {
    return unpackNested(this) as RecursiveVariantValue<S>;
};

export {
    type ContextualInput,
    type VariantByteArray,
    type RecursiveVariantValue,
    type ShallowVariantValue,
    Variant,
    type VariantConstructor,
    type VariantInput,
    type VariantValue,
};
