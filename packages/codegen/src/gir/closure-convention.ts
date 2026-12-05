import type { Library } from "./library.js";
import type { GirNamespace } from "./namespace.js";
import type { GirParameter } from "./parameter.js";
import type { TypeId } from "./type-id.js";
import type { GirType } from "./type.js";

const UNTYPED_POINTER_CTYPE = /^(?:const\s+)?(?:g(?:const)?pointer|void\s*\*)$/u;

const underlying = (library: Library, ref: TypeId | undefined): GirType | undefined => {
    const type = ref === undefined ? undefined : library.typeFor(ref);

    return type?.kind === "alias" ? underlying(library, type.value.target) : type;
};

const isUntypedPointer = (library: Library, parameter: GirParameter | undefined): parameter is GirParameter => {
    if (parameter?.direction !== "in" || !UNTYPED_POINTER_CTYPE.test(parameter.cType?.trim() ?? "")) {
        return false;
    }

    const type = underlying(library, parameter.type);

    return type?.kind === "primitive" && type.category === "pointer";
};

const takesUserData = (library: Library, parameter: GirParameter): boolean => {
    const type = underlying(library, parameter.type);

    return (
        type?.kind === "callback" &&
        type.value.parameters.some(
            (argument) =>
                argument.closureIndex !== undefined ||
                ((argument.name === "user_data" || argument.name === "data") && isUntypedPointer(library, argument)),
        )
    );
};

/**
 * Ties each callback parameter that GIR leaves without a `closure` annotation to the untyped pointer
 * next to it, following GLib's `callback, user_data` and `user_data, GDestroyNotify` conventions, so
 * the binding fills that pointer with its own closure data as it does for annotated callbacks. A
 * pointer whose ownership moves to the callee is the value being handed over, never closure data.
 */
const inferCallbackClosures = (library: Library, parameters: GirParameter[]): void => {
    const claimed = new Set(
        parameters
            .flatMap((parameter) => [parameter.closureIndex, parameter.destroyIndex])
            .filter((index) => index !== undefined),
    );

    for (const [index, parameter] of parameters.entries()) {
        if (parameter.closureIndex !== undefined || claimed.has(index) || !takesUserData(library, parameter)) {
            continue;
        }

        const dataIndex = [index + 1, index - 1].find(
            (candidate) =>
                !claimed.has(candidate) &&
                isUntypedPointer(library, parameters[candidate]) &&
                parameters[candidate]?.transferOwnership === "none",
        );

        if (dataIndex !== undefined) {
            parameter.closureIndex = dataIndex;
            claimed.add(dataIndex);
        }
    }
};

const inferNamespaceClosures = (library: Library, namespace: GirNamespace): void => {
    const owners = [...namespace.classes, ...namespace.interfaces, ...namespace.records];
    const callables = [
        ...namespace.functions,
        ...owners.flatMap((owner) => [...owner.constructors, ...owner.methods, ...owner.functions]),
    ];

    for (const callable of callables) {
        inferCallbackClosures(library, callable.parameters);
    }
};

export { inferNamespaceClosures };
