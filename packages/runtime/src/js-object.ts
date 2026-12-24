import { type ExternalObject, type Handle, newObject, registerClass as nativeRegisterClass } from "./native.js";
import { getHandle, registerWrapper } from "./registry.js";
import { TYPE_OBJECT } from "./type.js";

/**
 * The JavaScript object of a GObject that carries `value`, so that a `GValue` can hold any JavaScript value. It is no
 * wrapper class of the GObject's type, since those can be collected before the GObject and the value with them.
 */
class JsObject {
    readonly value: unknown;

    constructor(value: unknown) {
        this.value = value;
    }
}

const registration: { type?: bigint } = {};

/** The GType of the values that a property declared with `GObject.paramSpecJsobject` holds. */
const getJsObjectType = (): bigint =>
    (registration.type ??= nativeRegisterClass("GtkxJsObject", TYPE_OBJECT, { flags: 0, vfuncs: [], interfaces: [] }));

/** Same as comparing with {@link getJsObjectType}, without registering the type in an app that never uses it. */
const isJsObjectType = (type: bigint): boolean => type === registration.type;

/** Returns a new GObject that keeps `value` alive for as long as something holds it. */
function newJsObject(value: unknown): ExternalObject<Handle> {
    const wrapper = new JsObject(value);
    newObject(getJsObjectType(), [], [], wrapper, registerWrapper);

    return getHandle(wrapper);
}

export { getJsObjectType, isJsObjectType, JsObject, newJsObject };
