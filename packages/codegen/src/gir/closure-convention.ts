import type { Library } from "./library.js";
import type { GirParameter } from "./parameter.js";
import type { TypeId } from "./type-id.js";
import type { GirType } from "./type.js";
import { getCallables, type GirNamespace } from "./namespace.js";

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

const redirectUserDataClosures = (library: Library, parameters: GirParameter[]): void => {
    for (const [index, parameter] of parameters.entries()) {
        const callback = parameter.closureIndex === undefined ? undefined : parameters[parameter.closureIndex];

        if (callback !== undefined && underlying(library, callback.type)?.kind === "callback") {
            callback.closureIndex = index;
            parameter.closureIndex = undefined;
        }
    }
};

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

export { inferNamespaceClosures, isUntypedPointer };
