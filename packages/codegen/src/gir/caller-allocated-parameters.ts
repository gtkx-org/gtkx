import { isScalarRef } from "../analysis/type-shape.js";
import type { GirCallable } from "./parameter.js";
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
 * Whether a type is a record that GIR declares a pointer type, such as HarfBuzz's `hb_language_t`, so that an output
 * of it points to the record's pointer, through which the callee stores the record.
 */
const isPointerRecord = (type: GirType | undefined): boolean => type?.kind === "record" && type.value.pointer;

/**
 * The functions, virtual methods and callbacks a namespace declares, with the callbacks its classes, interfaces and
 * records declare inline as fields.
 */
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

/**
 * Corrects the caller-allocated parameters whose GIR types rule out caller allocation. A caller-allocated opaque
 * boxed record is an argument the caller passes and keeps, which may be null where the output was optional. A
 * caller-allocated container that the C type passes through a pointer to its pointer, or a caller-allocated record
 * that GIR declares a pointer type, is a result the callee stores. A caller-allocated scalar output, such as the
 * `gsize *` length of `g_tls_password_get_value`, is an ordinary output.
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

        if (isCalleeAllocatedContainer(type, parameter.cType) || isPointerRecord(type)) {
            parameter.callerAllocates = false;
        }
    }

    for (const parameter of getParameterizedCallables(library, namespace).flatMap((callable) => callable.parameters)) {
        if (parameter.callerAllocates && parameter.direction === "out" && isScalarRef(library, parameter.type)) {
            parameter.callerAllocates = false;
        }
    }
};

export { getParameterizedCallables, normalizeCallerAllocations };
