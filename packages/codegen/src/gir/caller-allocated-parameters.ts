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
 * Corrects the caller-allocated parameters whose GIR types rule out caller allocation. A caller-allocated opaque
 * boxed record is an argument the caller passes and keeps, which may be null where the output was optional.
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
    }
};

export { normalizeCallerAllocations };
