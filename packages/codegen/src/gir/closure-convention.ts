import type { Library } from "./library.js";
import { getCallables, type GirNamespace } from "./namespace.js";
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
 * Ties a callback parameter to its user data when GIR sets the user data's `closure` to the callback, as
 * g-ir-scanner writes a `closure` annotation on the user data in the GIR files of older distributions.
 */
const redirectUserDataClosures = (library: Library, parameters: GirParameter[]): void => {
    for (const [index, parameter] of parameters.entries()) {
        const callback = parameter.closureIndex === undefined ? undefined : parameters[parameter.closureIndex];

        if (callback !== undefined && underlying(library, callback.type)?.kind === "callback") {
            callback.closureIndex = index;
            parameter.closureIndex = undefined;
        }
    }
};

/**
 * Ties each callback parameter that GIR leaves without a `closure` annotation to the untyped pointer
 * next to it, following GLib's `callback, user_data` and `user_data, GDestroyNotify` conventions, so
 * the binding fills that pointer with its own closure data as it does for annotated callbacks. A
 * pointer whose ownership moves to the callee is the value being transferred, never closure data.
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

/**
 * Leaves user data that several callbacks of a call share to the last of them, whose destroy notify releases it, and
 * gives the others its scope, since the callee drops them together. No notify refers to the others, so when that scope is
 * `notified` they stay for the life of the process.
 */
const separateSharedClosures = (parameters: GirParameter[]): void => {
    for (const parameter of parameters) {
        const owner = parameters.findLast(({ closureIndex }) => closureIndex === parameter.closureIndex);

        if (parameter.closureIndex !== undefined && owner !== undefined && owner !== parameter) {
            parameter.closureIndex = undefined;
            parameter.destroyIndex = undefined;
            parameter.scope = owner.scope;
        }
    }
};

const inferNamespaceClosures = (library: Library, namespace: GirNamespace): void => {
    for (const callable of getCallables(namespace)) {
        redirectUserDataClosures(library, callable.parameters);
        inferCallbackClosures(library, callable.parameters);
        separateSharedClosures(callable.parameters);
    }
};

export { inferNamespaceClosures };
