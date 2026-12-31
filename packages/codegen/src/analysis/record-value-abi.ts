import type { GirField } from "../gir/field.js";
import type { GirRecord } from "../gir/record.js";
import type { CArrayType, TypeId } from "../gir/type-id.js";
import type { EntityType } from "../gir/type.js";
import type { ModuleContext } from "../writer/context.js";
import { PRIMITIVE_SIZE, type PrimitiveCategory } from "../gir/primitives.js";
import { computeRecordFieldSlots, recordInlineSize } from "../store/gi/record-layout.js";
import { privateName } from "../writer/emit.js";
import { cTypePointerDepth, underlyingType } from "./type-shape.js";

type Atom = { kind: string; size: number; offset: number };
type Layout = { atoms: Atom[]; size: number };

const integerKind = (size: number): string => (size === 8 ? "biguint64" : `uint${String(size * 8)}`);
const atomLayout = (kind: string, size: number): Layout => ({ atoms: [{ kind, size, offset: 0 }], size });

const placeAtoms = ({ atoms }: Layout, offset: number): Atom[] =>
    atoms.map((atom) => ({ ...atom, offset: atom.offset + offset }));

const isSameLayout = (layout: Layout, other: Layout): boolean =>
    layout.size === other.size &&
    layout.atoms.length === other.atoms.length &&
    layout.atoms.every((atom, index) => {
        const counterpart = other.atoms[index];

        return counterpart?.kind === atom.kind && counterpart.size === atom.size && counterpart.offset === atom.offset;
    });

const unionLayout = (members: Layout[], atoms: Atom[], size: number): Layout | undefined => {
    const [first] = members;

    if (first === undefined || atoms.length === 0 || size > 8) {
        return undefined;
    }

    if (members.every((member) => isSameLayout(member, first))) {
        return first;
    }

    const isFloatOnly = atoms.every((atom) => atom.kind.startsWith("float"));

    return isFloatOnly || Math.max(...atoms.map((atom) => atom.size)) !== size
        ? undefined
        : atomLayout(integerKind(size), size);
};

const fieldsLayout = (
    context: ModuleContext,
    fields: GirField[],
    isUnion: boolean,
    seen: Set<string>,
): Layout | undefined => {
    const { slots, size } = computeRecordFieldSlots(context, fields, isUnion);
    const atoms: Atom[] = [];
    const members: Layout[] = [];

    for (const { field, slot } of slots) {
        const layout =
            field.inlineMembers === undefined
                ? typeLayout(context, field.type, field.cType, seen)
                : fieldsLayout(context, field.inlineMembers, field.isInlineUnion, seen);

        if (layout === undefined) {
            return undefined;
        }

        members.push(layout);
        atoms.push(...placeAtoms(layout, slot.byteOffset));
    }

    return isUnion ? unionLayout(members, atoms, size) : { atoms, size };
};

const primitiveLayout = (category: PrimitiveCategory): Layout | undefined => {
    const size = PRIMITIVE_SIZE[category];

    if (size === 0) {
        return undefined;
    }

    return atomLayout(category === "float32" || category === "float64" ? category : integerKind(size), size);
};

const fixedArrayLayout = (context: ModuleContext, type: CArrayType, seen: Set<string>): Layout | undefined => {
    if (type.fixedSize === undefined) {
        return undefined;
    }

    const item = typeLayout(context, type.element, type.elementCType, seen);

    if (item === undefined) {
        return undefined;
    }

    return {
        atoms: Array.from({ length: type.fixedSize }, (_, index) => placeAtoms(item, index * item.size)).flat(),
        size: item.size * type.fixedSize,
    };
};

const recordLayout = (
    context: ModuleContext,
    { namespace, value }: Extract<EntityType, { kind: "record" }>,
    seen: Set<string>,
): Layout | undefined => {
    const key = `${namespace.name}.${value.name}`;

    if (seen.has(key) || value.opaque || value.disguised || value.fields.length === 0) {
        return undefined;
    }

    seen.add(key);
    const layout = fieldsLayout(context, value.fields, value.isUnion, seen);
    seen.delete(key);

    return layout;
};

function typeLayout(
    context: ModuleContext,
    ref: TypeId | undefined,
    cType: string | undefined,
    seen: Set<string>,
): Layout | undefined {
    if (cTypePointerDepth(cType) > 0) {
        return atomLayout("buffer", 8);
    }

    const type = underlyingType(context.library, ref);

    switch (type?.kind) {
        case "primitive": {
            return primitiveLayout(type.category);
        }
        case "enum": {
            return atomLayout("int32", 4);
        }
        case "carray": {
            return fixedArrayLayout(context, type, seen);
        }
        case "record": {
            return recordLayout(context, type, seen);
        }
        case undefined:
        case "alias":
        case "callback":
        case "class":
        case "hashtable":
        case "interface":
        case "list":
        case "varargs": {
            return undefined;
        }
    }
}

const recordValueAbi = (context: ModuleContext, record: GirRecord): string[] | undefined => {
    const layout = fieldsLayout(context, record.fields, record.isUnion, new Set());

    if (layout === undefined || recordInlineSize(context, record) !== layout.size) {
        return undefined;
    }

    const fields: string[] = [];
    let cursor = 0;
    let alignment = 1;

    for (const atom of layout.atoms.sort((a, b) => a.offset - b.offset || b.size - a.size)) {
        if (atom.offset + atom.size <= cursor) {
            continue;
        }

        const aligned = Math.ceil(cursor / atom.size) * atom.size;

        if (atom.offset !== aligned) {
            return undefined;
        }

        fields.push(`${privateName("t")}.${atom.kind}`);
        cursor = aligned + atom.size;
        alignment = Math.max(alignment, atom.size);
    }

    return fields.length > 0 && Math.ceil(cursor / alignment) * alignment === layout.size ? fields : undefined;
};

const byValueRecordAbi = (
    context: ModuleContext,
    ref: TypeId | undefined,
    cType: string | undefined,
): string[] | undefined => {
    const type = underlyingType(context.library, ref);

    if (type?.kind !== "record" || cType === undefined || cTypePointerDepth(cType) !== 0) {
        return undefined;
    }

    const spelling = (name: string): string => name.replaceAll(/\bconst\b|\s+/gu, "");

    if (type.value.cType === undefined || spelling(type.value.cType) !== spelling(cType)) {
        return undefined;
    }

    return recordValueAbi(context, type.value);
};

export { byValueRecordAbi };
