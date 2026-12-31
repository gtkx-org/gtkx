import type { ParseContext } from "./type-id.js";
import { BORROWED_PARAMETERS } from "./borrowed-parameters.js";
import { FORKED_CHILD_CALLBACKS } from "./forked-child-callbacks.js";
import { applyHandlerOverrides, type GirFunction } from "./function.js";
import { HIDDEN_CALLBACK_PARAMETERS } from "./hidden-symbols.js";
import { type GirCallable, parseCallable } from "./parameter.js";
import { attr, type RawNode } from "./parse.js";

type GirCallback = GirCallable & { cType: string | undefined };

const callbackFromNode = (node: RawNode, context: ParseContext, owner?: string): GirCallback => {
    const callback = { ...parseCallable(node, context), cType: attr(node, "c:type") };
    callback.introspectable &&= !FORKED_CHILD_CALLBACKS.has(owner ?? "");

    if (owner !== undefined) {
        applyHandlerOverrides(owner, callback, node, context);

        for (const parameter of callback.parameters) {
            const key = `${owner}:${parameter.name}`;
            parameter.isBorrowed = BORROWED_PARAMETERS.has(key);
            parameter.isHidden = HIDDEN_CALLBACK_PARAMETERS.has(key);
        }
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
    getProperty: undefined,
    instance: undefined,
    parameters: callback.parameters,
    returnValue: callback.returnValue,
});

export { callbackFromNode, callbackAsFunction, type GirCallback };
