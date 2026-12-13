/**
 * The array parameters, keyed by `<C identifier>:<parameter>`, of calls that do what they are for when the array is
 * empty, as `g_object_newv` constructs an object with default properties. Such a call stays when JavaScript can
 * neither create nor obtain the records the array holds. GIR does not say whether a call needs an array's elements.
 */
const EMPTY_ARRAY_PARAMETERS: ReadonlySet<string> = new Set(["g_initable_newv:parameters", "g_object_newv:parameters"]);

export { EMPTY_ARRAY_PARAMETERS };
