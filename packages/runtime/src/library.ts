import { type BoxedDescriptor, boxedT, type FundamentalDescriptor, fundamentalT } from "./descriptors.js";

const LIB = "libgobject-2.0.so.0,libglib-2.0.so.0";
const VALUE_SIZE = 24;

const VALUE_T: BoxedDescriptor = boxedT("GValue", {
    sharedLibrary: LIB,
    getTypeFnName: "g_value_get_type",
    size: VALUE_SIZE,
});

const CONST_VALUE_T: BoxedDescriptor = { ...VALUE_T, isConst: true };

const ERROR_T: BoxedDescriptor = boxedT("GError", {
    ownership: "full",
    sharedLibrary: LIB,
    getTypeFnName: "g_error_get_type",
    size: 16,
});

const PARAM_T: FundamentalDescriptor = fundamentalT(LIB, "g_param_spec_ref", "g_param_spec_unref", {
    ownership: "borrowed",
    typeName: "GParam",
});

const VARIANT_T: FundamentalDescriptor = fundamentalT(LIB, "g_variant_ref", "g_variant_unref", {
    ownership: "borrowed",
    typeName: "GVariant",
});

export { CONST_VALUE_T, ERROR_T, LIB, VALUE_SIZE, VALUE_T, PARAM_T, VARIANT_T };
