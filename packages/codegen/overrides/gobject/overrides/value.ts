import { type JsValue } from "@gtkx/runtime";
import { argumentRejection, getBoxedValue, getHandle, setBoxedValue } from "@gtkx/runtime/internal";
import { Value } from "../gobject.js";

const SET_BOXED_ARGS = [{}, { name: "vBoxed" }];

Value.prototype.getBoxed = function <T = unknown>(this: Value): T {
    return getBoxedValue(getHandle(this)) as T;
};

Value.prototype.setBoxed = function setBoxed(this: Value, boxed: JsValue | object): void {
    const value = getHandle(this);

    try {
        setBoxedValue(value, boxed);
    } catch (error) {
        throw argumentRejection("g_value_set_boxed", SET_BOXED_ARGS, setBoxed)(1, error);
    }
};
