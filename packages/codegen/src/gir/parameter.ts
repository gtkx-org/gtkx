import type { ParseContext, TypeId } from "./type-id.js";
import { documentedFromNode, type GirAnnotations } from "./annotations.js";
import {
    attr,
    getChild,
    getChildren,
    getDoc,
    intAttr,
    isAttrTrue,
    nameAttr,
    parseEnumAttr,
    type RawNode,
} from "./parse.js";
import { typeCTypeFromNode, typeRefFromNode } from "./type-ref.js";

type ParameterDirection = "in" | "out" | "inout";
type ParameterTransfer = "none" | "full" | "container" | "elements" | "floating";
type CallbackScope = "call" | "notified" | "async" | "forever";

/** An integer parameter that holds the length of a string parameter, which a call checks the string against. */
type StringLengthBound = {
    /** The position of the integer parameter among the callable's parameters. */
    lengthIndex: number;
    /** The position of the parameter holding the offset the length counts from. */
    offsetIndex: number | undefined;
    unit: "bytes" | "characters";
    wholeString: "negative" | "minusOne" | undefined;
};

type GirParameter = {
    name: string;
    type: TypeId | undefined;
    cType: string | undefined;
    doc: string | undefined;
    direction: ParameterDirection;
    transferOwnership: ParameterTransfer;
    nullable: boolean;
    /** Whether an override records that the parameter is never null. */
    isNeverNull: boolean;
    optional: boolean;
    callerAllocates: boolean;
    scope: CallbackScope | undefined;
    closureIndex: number | undefined;
    destroyIndex: number | undefined;
    isVarargs: boolean;
    /** For a `GObject.Closure` parameter, the callback type the callee invokes the closure as. */
    closureSignature: TypeId | undefined;
    /** For a `GObject.Closure` parameter, the callback type whose arguments the callee gives the closure as values. */
    closureHandler: TypeId | undefined;
    /** For a string parameter, the integer parameters that hold its length. */
    stringLengths: StringLengthBound[];
    /** For a size parameter, whether the callee reads `-1` as everything. */
    isSizeOrAll: boolean;
    /** For a string parameter, whether the callee reads it as a GVariant type string, which a call checks first. */
    isVariantTypeString: boolean;
    /** For a boolean parameter that claims the data needs no check, whether a call ignores it and passes `false`. */
    isIgnoredTrust: boolean;
    /** For a callback parameter, whether the call runs the callback in the child process it forks, so it takes `null`. */
    isForkedChildCallback: boolean;
    /** For a callback parameter, whether the callee looks the callback up by its address, so it only finds `null`. */
    isLookedUpCallback: boolean;
    /** For a record parameter, whether the call releases what the record holds, so the record ends when it returns. */
    isReleased: boolean;
    /** For a caller-allocated record, whether the call fills it only when it returns true, so it ends otherwise. */
    isReleasedOnFailure: boolean;
    /** For a mini object the call takes over, whether it needs the only reference, so the wrapper gives up its own. */
    isHandedOver: boolean;
    /** For a callback's mini object, whether it is borrowed as a virtual method's is, so its caller can write to it. */
    isBorrowed: boolean;
};

type GirReturnValue = {
    type: TypeId | undefined;
    cType: string | undefined;
    doc: string | undefined;
    transferOwnership: ParameterTransfer;
    nullable: boolean;
    skip: boolean;
};

type GirCallable = {
    name: string;
    doc: string | undefined;
    annotations: GirAnnotations;
    parameters: GirParameter[];
    returnValue: GirReturnValue;
    throws: boolean;
    introspectable: boolean;
};

const DIRECTIONS: Set<ParameterDirection> = new Set(["in", "out", "inout"]);
const TRANSFERS: Set<ParameterTransfer> = new Set(["none", "full", "container"]);
const SCOPES: Set<CallbackScope> = new Set(["call", "notified", "async", "forever"]);

const parameterCType = (node: RawNode): string | undefined =>
    typeCTypeFromNode(node) ?? attr(getChild(node, "array"), "c:type");

/** Whether the value an output parameter holds points at `const` data, spelled with `const` or as `gconstpointer`. */
const isConstOutput = (node: RawNode): boolean =>
    attr(node, "direction") === "out" &&
    /(?:\bconst\b[^*]*\*|^gconstpointer)[^*]*\*$/u.test(parameterCType(node) ?? "");

/**
 * GIR marks an output as transferred in full unless its author says otherwise. One that points at `const` data stays the
 * library's, so it reads as lent.
 *
 * GIR marks a `GPtrArray` transferred in full the same way whether or not its free function releases its elements. Most
 * libraries set one, and may keep the array too, so it reads as a container: its elements are the array's, and go with
 * it. The transfer overrides list the functions whose array leaves its elements to the caller.
 */
const transferOwnership = (node: RawNode): ParameterTransfer => {
    const transfer = parseEnumAttr(attr(node, "transfer-ownership"), TRANSFERS, "none", "transfer-ownership");

    if (transfer === "full" && isConstOutput(node)) {
        return "none";
    }

    return transfer === "full" && attr(getChild(node, "array"), "name") === "GLib.PtrArray" ? "container" : transfer;
};

const deriveElementTransfer = (transfer: ParameterTransfer): ParameterTransfer => {
    if (transfer === "container") {
        return "none";
    }

    return transfer === "elements" ? "full" : transfer;
};

const isInDirection = (node: RawNode): boolean =>
    parseEnumAttr(attr(node, "direction"), DIRECTIONS, "in", "direction") === "in";

const hasNullableAttr = (node: RawNode): boolean =>
    isAttrTrue(node, "nullable") || (isInDirection(node) && isAttrTrue(node, "allow-none"));

const hasOptionalAttr = (node: RawNode): boolean =>
    isAttrTrue(node, "optional") || (!isInDirection(node) && isAttrTrue(node, "allow-none"));

const parameterFromNode = (node: RawNode, context: ParseContext): GirParameter => ({
    name: nameAttr(node),
    type: typeRefFromNode(node, context),
    cType: parameterCType(node),
    doc: getDoc(node),
    direction: parseEnumAttr(attr(node, "direction"), DIRECTIONS, "in", "direction"),
    transferOwnership: transferOwnership(node),
    nullable: hasNullableAttr(node),
    isNeverNull: false,
    optional: hasOptionalAttr(node),
    callerAllocates: isAttrTrue(node, "caller-allocates"),
    scope: parseEnumAttr(attr(node, "scope"), SCOPES, undefined, "scope"),
    closureIndex: intAttr(node, "closure"),
    destroyIndex: intAttr(node, "destroy"),
    isVarargs: getChild(node, "varargs") !== undefined,
    closureSignature: undefined,
    closureHandler: undefined,
    stringLengths: [],
    isSizeOrAll: false,
    isVariantTypeString: false,
    isIgnoredTrust: false,
    isForkedChildCallback: false,
    isLookedUpCallback: false,
    isReleased: false,
    isReleasedOnFailure: false,
    isHandedOver: false,
    isBorrowed: false,
});

const isOutParameter = (parameter: GirParameter): boolean =>
    parameter.direction === "out" && !parameter.callerAllocates;

const isCallerAllocatedOut = (parameter: GirParameter): boolean =>
    parameter.direction === "out" && parameter.callerAllocates;

/** Whether the caller passes in an array whose records are storage it provides for the callee to fill in place. */
const isCallerAllocatedIn = (parameter: GirParameter): boolean =>
    parameter.direction === "in" && parameter.callerAllocates;

const isInoutParameter = (parameter: GirParameter): boolean => parameter.direction === "inout";

const returnValueFromNode = (node: RawNode | undefined, context: ParseContext): GirReturnValue => {
    if (node === undefined) {
        return {
            type: undefined,
            cType: undefined,
            doc: undefined,
            transferOwnership: "none",
            nullable: false,
            skip: false,
        };
    }

    return {
        type: typeRefFromNode(node, context),
        cType: parameterCType(node),
        doc: getDoc(node),
        transferOwnership: transferOwnership(node),
        nullable: hasNullableAttr(node),
        skip: isAttrTrue(node, "skip"),
    };
};

const parseCallable = (node: RawNode, context: ParseContext): GirCallable => {
    const parametersNode = getChild(node, "parameters");
    const parameterNodes = getChildren(parametersNode, "parameter");

    return {
        ...documentedFromNode(node),
        parameters: parameterNodes.map((parameter) => parameterFromNode(parameter, context)),
        returnValue: returnValueFromNode(getChild(node, "return-value"), context),
        throws: isAttrTrue(node, "throws"),
        introspectable: isAttrTrue(node, "introspectable", true),
    };
};

export {
    deriveElementTransfer,
    transferOwnership,
    parameterFromNode,
    isOutParameter,
    isCallerAllocatedIn,
    isCallerAllocatedOut,
    isInoutParameter,
    parseCallable,
    type ParameterTransfer,
    type GirParameter,
    type GirReturnValue,
    type GirCallable,
};
