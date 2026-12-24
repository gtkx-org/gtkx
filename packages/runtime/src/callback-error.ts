import { createLogger, type Logger } from "@gtkx/utils";
import type { CallbackFailure, ExternalObject, Handle } from "./native.js";
import type { ErrorLike } from "./error.js";
import { bind } from "./bind.js";
import { int32T, stringT, uint32T } from "./descriptors.js";
import { ERROR_T, LIB } from "./library.js";
import { resolveType } from "./type-lookup.js";

const log: Logger = createLogger("runtime");
const cache: { newError?: ReturnType<typeof bind>; quark?: number; errorType?: bigint } = {};

const isError = (value: unknown): value is ErrorLike =>
    typeof value === "object" &&
    value !== null &&
    "__type__" in value &&
    value.__type__ === (cache.errorType ??= resolveType(LIB, "g_error_get_type"));

class CallbackError extends Error implements CallbackFailure {
    readonly nativeError: ExternalObject<Handle>;
    readonly thrown: unknown;
    readonly onStored: (() => void) | undefined;

    constructor(nativeError: ExternalObject<Handle>, thrown: unknown, onStored: (() => void) | undefined) {
        super();
        this.nativeError = nativeError;
        this.thrown = thrown;
        this.onStored = onStored;
    }
}

const objectMessage = (thrown: object): string => {
    const message: unknown = Reflect.get(thrown, "message");

    return typeof message === "string" && message !== "" ? message : "JavaScript exception";
};

const errorMessage = (thrown: unknown): string => {
    if (typeof thrown === "string") {
        return thrown;
    }

    return typeof thrown === "object" && thrown !== null ? objectMessage(thrown) : "JavaScript exception";
};

/**
 * Turns what the callback `name` threw into the failure its native caller receives as a `GError`. Outside production,
 * an exception that is not a `GLib.Error` is printed once the caller has the error, since the caller may ignore it.
 */
const callbackFailure = (name: string, thrown: unknown): CallbackError => {
    const isWrapped = isError(thrown);
    let domain: number;
    if (isWrapped) {
        domain = thrown.domain;
    } else {
        cache.quark ??= bind(
            LIB,
            "g_quark_from_string",
            [stringT("borrowed")],
            uint32T,
        )("gtkx-js-error-quark") as number;
        domain = cache.quark;
    }
    const code = isWrapped ? thrown.code : 0;
    const message = isWrapped ? thrown.message : errorMessage(thrown);
    cache.newError ??= bind(LIB, "g_error_new_literal", [uint32T, int32T, stringT("borrowed")], ERROR_T);
    const nativeError = cache.newError(domain, code, message.replaceAll("\0", "�"));

    const print = (): void => {
        log.error(`exception in ${name}`, thrown);
    };

    return new CallbackError(
        nativeError as ExternalObject<Handle>,
        thrown,
        isWrapped || process.env.NODE_ENV === "production" ? undefined : print,
    );
};

export { callbackFailure, isError };
