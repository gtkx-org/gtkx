import { attr, getChild, getDoc, isAttrTrue, type RawNode } from "./parse.js";
import { primitiveCategory } from "./primitives.js";

/**
 * A `NULL` that documentation names as a result, or the `(nullable)` annotation where the scanner left it in the text.
 * The terminator of an array and a `NULL` that the text rules out, as in `never %NULL`, name no result.
 */
const NULL_RESULT =
    /(?<!(?:[Nn]ever|[Cc]annot|not|non)[-\s]+(?:(?:be|returns?)\s+)?[%#@`]?)\bNULL\b(?!`?[-\s]+terminat)|\(nullable\)/u;

/**
 * Whether the documentation of what `callable` returns names `NULL` as a result. That of a callable that throws names
 * the `NULL` that comes with its error, which no caller receives.
 */
const isNullDocumented = (callable: RawNode): boolean => {
    const returnValue = getChild(callable, "return-value");
    const category = primitiveCategory(attr(getChild(returnValue, "type"), "name") ?? "");
    const isPointer = category === undefined || category === "string" || category === "pointer";

    return isPointer && !isAttrTrue(callable, "throws") && NULL_RESULT.test(getDoc(returnValue) ?? "");
};

export { isNullDocumented };
