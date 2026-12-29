import type { SignalHandlerId } from "./signal.js";
import { bind } from "./bind.js";
import { biguint64T, booleanT, bufferT, callbackT, objectT, stringT, uint32T, voidT } from "./descriptors.js";
import { LIB } from "./library.js";
import { type ExternalObject, type Handle, isHandleAlive } from "./native.js";
import { getHandle } from "./registry.js";

type NativeHandle = ExternalObject<Handle>;
type DetailedSignal = { id: number; detail: number };

const findHandler = bind(
    LIB,
    "g_signal_handler_find",
    [bufferT, uint32T, uint32T, uint32T, bufferT, bufferT, bufferT],
    biguint64T,
);

const disconnectHandler = bind(LIB, "g_signal_handler_disconnect", [bufferT, biguint64T], voidT);
const isConnected = bind(LIB, "g_signal_handler_is_connected", [bufferT, biguint64T], booleanT);

const SIGNAL_CALLBACK = callbackT([{ ...objectT(), isCallScoped: true }, bufferT], voidT, {
    hasUserData: true,
    userDataIndex: 1,
    hasDestroy: true,
    destroyKind: "closureNotify",
    scope: "notified",
});

const connectSignal = bind(
    LIB,
    "g_signal_connect_data",
    [objectT(), stringT("borrowed"), SIGNAL_CALLBACK, uint32T],
    biguint64T,
);

const isNativeHandleAlive: (handle: NativeHandle) => boolean = isHandleAlive;

function findNativeSignalHandler(
    instance: NativeHandle,
    mask: number,
    signal: DetailedSignal,
    data: NativeHandle | null,
): SignalHandlerId {
    return findHandler(instance, mask, signal.id, signal.detail, null, null, data) as SignalHandlerId;
}

function disconnectNativeSignalHandlers(handle: NativeHandle, ids: Iterable<SignalHandlerId>): void {
    if (!isNativeHandleAlive(handle)) {
        return;
    }

    for (const id of ids) {
        if (isConnected(handle, id)) {
            disconnectHandler(handle, id);
        }
    }
}

function connectNativeSignal(instance: object, signal: string, handler: () => void, flags: number): void {
    connectSignal(getHandle(instance), signal, handler, flags);
}

export {
    connectNativeSignal,
    disconnectNativeSignalHandlers,
    findNativeSignalHandler,
    isNativeHandleAlive,
    type NativeHandle,
};
