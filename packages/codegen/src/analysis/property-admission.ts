import type { Library } from "../gir/library.js";
import { type GirProperty, isConstructableProperty } from "../gir/property.js";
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

const isWritableProperty = (property: GirProperty): boolean =>
    isConstructableProperty(property) && !property.constructOnly;

const hasPropertyAccessor = (library: Library, property: GirProperty): boolean =>
    isEmittableProperty(library, property) && (property.readable || isWritableProperty(property));

export { hasPropertyAccessor, isEmittableProperty, isWritableProperty };
