import { applyCallableOverrides, type GirFunction } from "./function.js";
import type { ParseContext } from "./type-id.js";
import { type GirCallable, parseCallable } from "./parameter.js";
import type { RawNode } from "./parse.js";

type GirCallback = GirCallable;

const callbackFromNode = (node: RawNode, context: ParseContext, owner?: string): GirCallback => {
    const callback = parseCallable(node, context);

    if (owner !== undefined) {
        applyCallableOverrides(owner, callback, node, context);
    }

    return callback;
};

const callbackAsFunction = (callback: GirCallback): GirFunction => ({
    name: callback.name,
    doc: callback.doc,
    annotations: callback.annotations,
    cIdentifier: undefined,
    movedTo: undefined,
    throws: callback.throws,
    introspectable: callback.introspectable,
    shadowedBy: undefined,
    finishFunc: undefined,
    instance: undefined,
    parameters: callback.parameters,
    returnValue: callback.returnValue,
});

export { callbackFromNode, callbackAsFunction, type GirCallback };
