import { attr, getChild, getDoc, type RawNode } from "./parse.js";
import { primitiveCategory } from "./primitives.js";

const NULL_VALUE =
    /(?<!(?:[Nn]ever|[Cc]annot|not|non)[-\s]+(?:(?:be|returns?)\s+)?[%#@`]?)\bNULL\b(?!`?[-\s]+terminat)|\(nullable\)/u;

const isNullDocumented = (value: RawNode | undefined): boolean => {
    const category = primitiveCategory(attr(getChild(value, "type"), "name") ?? "");
    const isPointer = category === undefined || category === "string" || category === "pointer";

    return isPointer && NULL_VALUE.test(getDoc(value) ?? "");
};

export { isNullDocumented };
