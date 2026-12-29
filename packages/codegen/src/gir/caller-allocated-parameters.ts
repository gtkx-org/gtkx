import type { Library } from "./library.js";
import type { GirCallable, GirParameter } from "./parameter.js";
import type { GirType } from "./type.js";
import { isScalarRef } from "../analysis/type-shape.js";
import { getCallables, type GirNamespace } from "./namespace.js";
import { isBoxedRecord } from "./record.js";

const isCallerCreatedRecord = (type: GirType | undefined): boolean =>
    type?.kind === "record" && type.value.opaque && isBoxedRecord(type.value);

const isCalleeAllocatedContainer = (type: GirType | undefined, cType: string | undefined): boolean =>
    (type?.kind === "list" || type?.kind === "hashtable") && (cType?.match(/\*/gu)?.length ?? 0) > 1;

const isPointerRecord = (type: GirType | undefined): boolean => type?.kind === "record" && type.value.pointer;

const getParameterizedCallables = (library: Library, namespace: GirNamespace): GirCallable[] => {
    const owners = [...namespace.classes, ...namespace.interfaces, ...namespace.records];

    const fieldCallbacks = owners
        .flatMap((owner) => owner.fields)
        .map((field) => (field.type === undefined ? undefined : library.typeFor(field.type)))
        .filter((type) => type?.kind === "callback")
        .map((type) => type.value);

    return [
        ...getCallables(namespace),
        ...[...namespace.classes, ...namespace.interfaces].flatMap((owner) => owner.vfuncs),
        ...namespace.callbacks,
        ...fieldCallbacks,
    ];
};

const normalizeCallerAllocation = (library: Library, parameter: GirParameter): void => {
    const type =
        parameter.callerAllocates && parameter.type !== undefined ? library.typeFor(parameter.type) : undefined;

    if (isCallerCreatedRecord(type)) {
        parameter.direction = "in";
        parameter.callerAllocates = false;
        parameter.transferOwnership = "none";
        parameter.nullable ||= parameter.optional;
    }

    if (isCalleeAllocatedContainer(type, parameter.cType) || isPointerRecord(type)) {
        parameter.callerAllocates = false;
    }
};

const normalizeCallerAllocations = (library: Library, namespace: GirNamespace): void => {
    for (const parameter of getCallables(namespace).flatMap((callable) => callable.parameters)) {
        normalizeCallerAllocation(library, parameter);
    }

    for (const parameter of getParameterizedCallables(library, namespace).flatMap((callable) => callable.parameters)) {
        if (parameter.callerAllocates && parameter.direction === "out" && isScalarRef(library, parameter.type)) {
            parameter.callerAllocates = false;
        }
    }
};

export { getParameterizedCallables, normalizeCallerAllocations };
