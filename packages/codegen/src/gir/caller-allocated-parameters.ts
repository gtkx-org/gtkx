import type { Library } from "./library.js";
import type { GirType } from "./type.js";
import { getCallables, type GirNamespace } from "./namespace.js";
import { isBoxedRecord } from "./record.js";

/**
 * Whether a type is an opaque boxed record, such as HarfBuzz's `hb_set_t`, whose size the caller cannot know, so
 * the caller passes one it created and the callee adds to it.
 */
const isCallerCreatedRecord = (type: GirType | undefined): boolean =>
    type?.kind === "record" && type.value.opaque && isBoxedRecord(type.value);

/**
 * Whether a parameter of a list, array or hash table type takes a pointer to the container's pointer, such as a
 * `GArray**`, through which the callee stores a container it allocates.
 */
const isCalleeAllocatedContainer = (type: GirType | undefined, cType: string | undefined): boolean =>
    (type?.kind === "list" || type?.kind === "hashtable") && (cType?.match(/\*/gu)?.length ?? 0) > 1;

/**
 * Corrects the caller-allocated parameters whose GIR types rule out caller allocation. A caller-allocated opaque
 * boxed record is an argument the caller passes and keeps, which may be null where the output was optional. A
 * caller-allocated container that the C type passes through a pointer to its pointer is a result the callee allocates.
 */
const normalizeCallerAllocations = (library: Library, namespace: GirNamespace): void => {
    for (const parameter of getCallables(namespace).flatMap((callable) => callable.parameters)) {
        const type =
            parameter.callerAllocates && parameter.type !== undefined ? library.typeFor(parameter.type) : undefined;

        if (isCallerCreatedRecord(type)) {
            parameter.direction = "in";
            parameter.callerAllocates = false;
            parameter.transferOwnership = "none";
            parameter.nullable ||= parameter.optional;
        }

        if (isCalleeAllocatedContainer(type, parameter.cType)) {
            parameter.callerAllocates = false;
        }
    }
};

export { normalizeCallerAllocations };
