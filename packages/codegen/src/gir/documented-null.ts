import { attr, getChild, getDoc, isAttrTrue, type RawNode } from "./parse.js";
import { primitiveCategory } from "./primitives.js";

const NULL_RESULT =
    /(?<!(?:[Nn]ever|[Cc]annot|not|non)[-\s]+(?:(?:be|returns?)\s+)?[%#@`]?)\bNULL\b(?!`?[-\s]+terminat)|\(nullable\)/u;

const isNullDocumented = (callable: RawNode): boolean => {
    const returnValue = getChild(callable, "return-value");
    const category = primitiveCategory(attr(getChild(returnValue, "type"), "name") ?? "");
    const isPointer = category === undefined || category === "string" || category === "pointer";

    return isPointer && !isAttrTrue(callable, "throws") && NULL_RESULT.test(getDoc(returnValue) ?? "");
};

export { isNullDocumented };
