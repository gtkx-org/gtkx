import { sanitizeIdentifier, sourceStringLiteral } from "@gtkx/utils";
import type { Library } from "../../gir/library.js";
import type { GirConstant } from "../../gir/namespace.js";
import type { PrimitiveCategory } from "../../gir/primitives.js";
import type { ModuleContext } from "../../writer/context.js";
import { isOpaquePointerAlias } from "../../analysis/scalar-pointer.js";
import { hasPrimitivePointer, hasScalarPointer, primitiveCategoryThroughAliases } from "../../analysis/type-shape.js";
import { isEmittableEntity } from "../../gir/emittable.js";
import { getDoc } from "./doc-spec.js";

const TRUE_VALUES: Set<string> = new Set(["true", "1"]);
const BIGINT_CATEGORIES: Set<PrimitiveCategory> = new Set(["bigint64", "biguint64", "gtype"]);

/**
 * Whether a constant is bound. One typed with a pointer alias, such as `GstAnalytics.MtdType`, is bound only when it is
 * 0, as `null`: any other value would be an address.
 */
const isEmittableConstant = (library: Library, constant: GirConstant): boolean =>
    isEmittableEntity(constant) &&
    (isOpaquePointerAlias(library, constant.type)
        ? constant.value.trim() === "0"
        : !hasPrimitivePointer(library, constant.type) && !hasScalarPointer(library, constant.type, constant.cType));

const generateConstant = (context: ModuleContext, constant: GirConstant): void => {
    if (!isEmittableConstant(context.library, constant)) {
        return;
    }

    const doc = getDoc(context.docLinks, constant);
    const name = sanitizeIdentifier(constant.name);
    const literal = constantLiteral(context, constant);
    const annotation = literal === "true" || literal === "false" ? `: ${literal}` : "";

    context.declare({
        name,
        code: `${doc}export const ${name}${annotation} = ${literal};`,
    });
};

const constantLiteral = (context: ModuleContext, constant: GirConstant): string => {
    if (isOpaquePointerAlias(context.library, constant.type)) {
        return "null";
    }

    const category = primitiveCategoryThroughAliases(context.library, constant.type);

    if (category === "string") {
        return sourceStringLiteral(constant.value);
    }

    if (category === "boolean") {
        return TRUE_VALUES.has(constant.value.trim()) ? "true" : "false";
    }

    return numericConstantLiteral(constant, category);
};

const numericConstantLiteral = (constant: GirConstant, category: PrimitiveCategory | undefined): string => {
    const value = constant.value.trim();

    if (!isNumericLiteral(value)) {
        return sourceStringLiteral(value);
    }

    return category !== undefined && BIGINT_CATEGORIES.has(category) ? `${value}n` : value;
};

const isNumericLiteral = (value: string): boolean => /^-?(?:\d+|\d*\.\d+)$/.test(value);

export { generateConstant, constantLiteral, isEmittableConstant };
