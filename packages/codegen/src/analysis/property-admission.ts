import type { Library } from "../gir/library.js";
import type { GirProperty } from "../gir/property.js";
import { hasUnsupportedCallback } from "./callback-shape.js";
import { hasUnsupportedHashTableSlot } from "./hash-table-admission.js";
import { hasInstancelessClass, hasPrimitivePointer, hasScalarPointer, hasUnknownLengthArray } from "./type-shape.js";

const isEmittableProperty = (library: Library, property: GirProperty): boolean =>
    property.introspectable &&
    !hasUnsupportedCallback(library, property.type) &&
    !hasUnsupportedHashTableSlot(library, property.type) &&
    !hasPrimitivePointer(library, property.type) &&
    !hasUnknownLengthArray(library, property.type) &&
    !hasInstancelessClass(library, property.type) &&
    !hasScalarPointer(library, property.type);

export { isEmittableProperty };
