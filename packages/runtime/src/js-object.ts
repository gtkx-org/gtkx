import { type ExternalObject, type Handle, newObject, registerClass as nativeRegisterClass } from "./native.js";
import { getHandle, registerWrapper } from "./registry.js";
import { TYPE_OBJECT } from "./type.js";

const registration: { type?: bigint } = {};

const getJsObjectType = (): bigint =>
    (registration.type ??= nativeRegisterClass("GtkxJsObject", TYPE_OBJECT, { flags: 0, vfuncs: [], interfaces: [] }));

const isJsObjectType = (type: bigint): boolean => type === registration.type;

function newJsObject(value: unknown): ExternalObject<Handle> {
    const wrapper = new JsObject(value);
    newObject(getJsObjectType(), [], [], wrapper, registerWrapper);

    return getHandle(wrapper);
}

class JsObject {
    readonly value: unknown;

    constructor(value: unknown) {
        this.value = value;
    }
}

export { getJsObjectType, isJsObjectType, JsObject, newJsObject };
